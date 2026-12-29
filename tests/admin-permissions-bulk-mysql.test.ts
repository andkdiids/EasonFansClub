import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'

const isolated = process.env.ADMIN_PERMISSIONS_BULK_MYSQL_URL

test('actual isolated MySQL + HTTP: bulk permissions are atomic, scoped, versioned, and race-safe', {
  skip: !isolated, timeout: 120_000,
}, async () => {
  const endpoint=new URL(isolated!)
  assert.equal(endpoint.protocol,'mysql:');assert.equal(endpoint.hostname,'127.0.0.1');assert.equal(endpoint.port,'33390');assert.equal(endpoint.pathname,'/ecfc_admin_permissions_bulk_qa')
  process.env.DATABASE_URL=endpoint.href
  process.env.JWT_SECRET=randomBytes(32).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(32).toString('hex')
  process.env.MOBILE_REFRESH_TOKEN_SECRET=randomBytes(32).toString('hex')
  const {PrismaClient}=await import('@prisma/client')
  const prisma=new PrismaClient({datasources:{db:{url:endpoint.href}}})
  const globalPrisma=globalThis as typeof globalThis & {prisma?:typeof prisma}
  assert.equal(globalPrisma.prisma,undefined);globalPrisma.prisma=prisma
  const {PATCH}=await import('../app/api/admin/admins/permissions/bulk/route')
  const {POST}=await import('../app/api/admin/admins/route')
  const {DELETE}=await import('../app/api/admin/admins/[userId]/route')
  const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
  const server=createServer(async(req,res)=>{
    try{
      const chunks:Buffer[]=[]
      for await(const chunk of req)chunks.push(Buffer.from(chunk))
      const headers=new Headers()
      for(const [key,value] of Object.entries(req.headers))if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(','):value)
      const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers,body: ['PATCH','POST'].includes(req.method||'')?Buffer.concat(chunks).toString('utf8'):undefined})
      const response=req.method==='PATCH'?await PATCH(request):req.method==='POST'?await POST(request):await DELETE(request,{params:Promise.resolve({userId:new URL(request.url).pathname.split('/').at(-1)!})})
      res.statusCode=response.status;response.headers.forEach((value,key)=>res.setHeader(key,value));res.end(await response.text())
    }catch(error){res.statusCode=500;res.end(String(error))}
  })
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port
  const [owner,actor,first,second,foreign,normal]=['bulk-owner','bulk-actor','bulk-first','bulk-second','bulk-foreign','bulk-normal']
  try{
    assert.equal(await prisma.adminAction.count(),0)
    const ids=[owner,actor,first,second,foreign,normal]
    await prisma.user.createMany({data:ids.map((id,index)=>({id,uid:[50,1,100,2,10,3][index],username:id,usernameNormalized:id,email:id+'@example.invalid',emailVerifiedAt:new Date(),nickname:id,passwordHash:'fixture-not-a-login',status:'ACTIVE',role:id===owner?'SUPER_ADMIN':id===normal?'USER':'ADMIN',canPlayFullMusic:id===first}))})
    await prisma.profile.createMany({data:ids.map(userId=>({userId,displayName:userId}))})
    await prisma.adminPermission.createMany({data:[
      ...['admin_manage','post_manage','reply_manage'].map(permissionKey=>({userId:actor,permissionKey})),
      {userId:first,permissionKey:'reply_manage'},
      {userId:second,permissionKey:'post_manage'},{userId:second,permissionKey:'reply_manage'},
      {userId:foreign,permissionKey:'user_manage'},
    ]})
    const token=async(id:string)=>{const user=await getMobileUserById(id);assert.ok(user);return (await issueMobileSession(user)).accessToken}
    const tokens={owner:await token(owner),actor:await token(actor),normal:await token(normal)}
    const current=async(id:string)=>prisma.user.findUniqueOrThrow({where:{id},include:{AdminPermission:{where:{enabled:true}}}})
    const change=async(userId:string,key:string,enabled:boolean)=>{const user=await current(userId);return {userId,expectedVersion:user.updatedAt.toISOString(),expectedEnabled:user.AdminPermission.some(row=>row.permissionKey===key),enabled}}
    const call=(key:string,changes:unknown[],auth=tokens.actor,additionalHeaders:Record<string,string>={})=>fetch(base+'/api/admin/admins/permissions/bulk',{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth,...additionalHeaders},body:JSON.stringify({permissionKey:key,changes})})
    const expected=[await change(first,'post_manage',true),await change(second,'post_manage',false)]
    const saved=await call('post_manage',expected)
    assert.equal(saved.status,200,await saved.clone().text())
    assert.equal((await saved.json()).updated.length,2)
    assert.deepEqual((await current(first)).AdminPermission.map(row=>row.permissionKey).sort(),['post_manage','reply_manage'])
    assert.deepEqual((await current(second)).AdminPermission.map(row=>row.permissionKey),['reply_manage'])
    assert.equal((await current(first)).canPlayFullMusic,true)
    assert.equal(await prisma.adminAction.count(),2)
    assert.equal((await call('post_manage',expected)).status,409)
    const allOrNone=[await change(second,'post_manage',true),await change(foreign,'post_manage',true)]
    assert.equal((await call('post_manage',allOrNone)).status,403)
    assert.equal((await current(second)).AdminPermission.some(row=>row.permissionKey==='post_manage'),false)
    assert.equal((await call('user_reward_manage',[await change(first,'user_reward_manage',true)])).status,403)
    assert.equal((await call('user_delete',[await change(first,'user_delete',true)])).status,403)
    assert.equal((await call('post_manage',[await change(actor,'post_manage',false)])).status,403)
    assert.equal((await call('post_manage',[await change(owner,'post_manage',true)])).status,400)
    assert.equal((await call('post_manage',[await change(normal,'post_manage',true)],tokens.owner)).status,409)
    assert.equal((await call('post_manage',[await change(second,'post_manage',true)],tokens.normal)).status,403)
    assert.equal((await call('post_manage',[await change(second,'post_manage',true)],tokens.owner,{'sec-fetch-site':'cross-site'})).status,403)
    const duplicate=await change(second,'post_manage',true)
    assert.equal((await call('post_manage',[duplicate,duplicate])).status,400)
    const left=await change(first,'stats_view',true),right=await change(first,'admin_manage',true)
    const races=await Promise.all([call('stats_view',[left],tokens.owner),call('admin_manage',[right],tokens.owner)])
    assert.deepEqual(races.map(response=>response.status).sort(),[200,409])
    const stale=await fetch(base+'/api/admin/admins',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tokens.owner},body:JSON.stringify({userId:first,permissions:['reply_manage'],canPlayFullMusic:true,expectedVersion:left.expectedVersion})})
    assert.equal(stale.status,409)
    const staleRemove=await fetch(base+'/api/admin/admins/'+first+'?expectedVersion='+encodeURIComponent(left.expectedVersion),{method:'DELETE',headers:{Authorization:'Bearer '+tokens.owner}})
    assert.equal(staleRemove.status,409)
    assert.equal(await prisma.adminAction.count(),3)
    const callMulti=(changes:unknown[],auth=tokens.actor)=>fetch(base+'/api/admin/admins/permissions/bulk',{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth},body:JSON.stringify({changes})})
    const group=async(userId:string,pairs:[string,boolean][])=>{
      const user=await current(userId)
      return {userId,expectedVersion:user.updatedAt.toISOString(),permissions:pairs.map(([permissionKey,enabled])=>({permissionKey,enabled,expectedEnabled:user.AdminPermission.some(row=>row.permissionKey===permissionKey)}))}
    }
    const groupFirst=await group(first,[['reply_manage',false],['music_manage',true]])
    const groupSecond=await group(second,[['post_manage',true],['reply_manage',false]])
    const firstBefore=(await current(first)).AdminPermission.map(row=>row.permissionKey).sort()
    const secondBefore=(await current(second)).AdminPermission.map(row=>row.permissionKey).sort()
    assert.equal((await callMulti([groupSecond,groupFirst])).status,403)
    assert.deepEqual((await current(first)).AdminPermission.map(row=>row.permissionKey).sort(),firstBefore)
    assert.deepEqual((await current(second)).AdminPermission.map(row=>row.permissionKey).sort(),secondBefore)
    assert.equal((await callMulti([groupSecond,await group(foreign,[['post_manage',true]])])).status,403)
    assert.equal((await callMulti([groupSecond,{...groupFirst,expectedVersion:expected[0].expectedVersion}],tokens.owner)).status,409)
    assert.equal((await callMulti([groupSecond,groupSecond],tokens.owner)).status,400)
    assert.equal((await callMulti([{...groupSecond,permissions:[groupSecond.permissions[0],groupSecond.permissions[0]]}],tokens.owner)).status,400)
    assert.equal((await callMulti([groupSecond,await group(actor,[['reply_manage',false]])])).status,403)
    assert.equal((await callMulti([groupSecond,await group(owner,[['post_manage',true]])],tokens.owner)).status,403)
    assert.equal(await prisma.adminAction.count(),3)
    const multi=await callMulti([groupFirst,groupSecond],tokens.owner)
    assert.equal(multi.status,200,await multi.clone().text())
    const updated=(await multi.json()).updated as {userId:string;version:string;permissions:{permissionKey:string;enabled:boolean}[]}[]
    assert.equal(updated.length,2)
    assert.equal(updated.every(row=>row.permissions.length===2),true)
    assert.deepEqual((await current(first)).AdminPermission.map(row=>row.permissionKey).sort(),firstBefore.filter(key=>key!=='reply_manage').concat('music_manage').sort())
    assert.deepEqual((await current(second)).AdminPermission.map(row=>row.permissionKey).sort(),['post_manage'])
    assert.equal((await current(first)).canPlayFullMusic,true)
    assert.equal(await prisma.adminAction.count(),7)
    assert.equal((await callMulti([groupFirst,groupSecond],tokens.owner)).status,409)
    // Existing roles/separate permissions survive; actor loses the managing permission immediately.
    assert.equal((await call('admin_manage',[await change(actor,'admin_manage',false)],tokens.owner)).status,200)
    assert.equal((await call('post_manage',[await change(second,'post_manage',true)],tokens.actor)).status,403)
    assert.equal((await current(first)).role,'ADMIN')
    assert.equal((await current(first)).canPlayFullMusic,true)
    assert.equal(await prisma.adminAction.count(),8)
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()))
    await prisma.$disconnect()
  }
})
