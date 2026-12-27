import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'

const url=process.env.HOME_MARKET_ISOLATED_MYSQL_URL
test('isolated MySQL and real HTTP: random published creator frames, revocation on warm ID cache and safe rule/account boundaries',{skip:!url,timeout:90_000},async()=>{
  const endpoint=new URL(url!)
  assert.equal(endpoint.hostname,'127.0.0.1');assert.equal(endpoint.port,'33392');assert.equal(endpoint.pathname,'/ecfc_home_market_qa')
  process.env.DATABASE_URL=endpoint.href
  process.env.JWT_SECRET=randomBytes(32).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(32).toString('hex')
  process.env.MOBILE_REFRESH_TOKEN_SECRET=randomBytes(32).toString('hex')
  const {PrismaClient}=await import('@prisma/client')
  const db=new PrismaClient({datasources:{db:{url:endpoint.href}}})
  const globalPrisma=globalThis as typeof globalThis&{prisma?:typeof db}
  assert.equal(globalPrisma.prisma,undefined)
  globalPrisma.prisma=db
  let server:ReturnType<typeof createServer>|undefined
  try{
    assert.equal(await db.frameMarketProduct.count(),0)
    const now=new Date()
    const owner='home-owner',closed='home-closed',viewer='home-viewer',other='home-other'
    await db.user.createMany({data:[owner,closed,viewer,other].map(id=>({id,username:id,usernameNormalized:id,email:id+'@example.invalid',emailVerifiedAt:now,nickname:id,passwordHash:'isolated-fixture',status:'ACTIVE',isDeleted:id===closed}))})
    await db.profile.createMany({data:[owner,closed,viewer,other].map(userId=>({userId,displayName:userId}))})
    const rule=await db.frameMarketRule.create({data:{version:1,enabled:true,effectiveAt:new Date(0),capEffectiveMonth:'2000-01',createdById:'isolated-test'}})
    const names=['valid-1','valid-2','valid-3','valid-4','valid-5','valid-6','unlisted','violating','disabled','pending','closed','wrong-tool']
    for(const name of names){
      const creatorId=name==='closed'?closed:owner
      const projectId='project-'+name,assetId='asset-'+name,submissionId='submission-'+name,frameId='frame-'+name
      await db.studioProject.create({data:{id:projectId,userId:creatorId,toolSlug:name==='wrong-tool'?'beads':'avatar-frame',title:'PRIVATE-SOURCE-'+name,data:{secretDraft:true},visibility:'PRIVATE'}})
      await db.frameMarketAsset.create({data:{id:assetId,ownerId:creatorId,storageKey:'private/'+name+'.gif',sha256:'0'.repeat(64),purpose:'FINAL',width:512,height:512,bytes:100}})
      await db.frameSubmission.create({data:{id:submissionId,projectId,creatorId,version:1,finalAssetId:assetId,name,description:'approved fixture',copyrightDeclaration:'private declaration',document:{secretDraft:true},sourceAssetIds:[],status:name==='pending'?'PENDING':'APPROVED'}})
      await db.avatarFrame.create({data:{id:frameId,name,imageUrl:'https://example.invalid/'+name+'.gif',status:name==='disabled'?'DISABLED':'ACTIVE'}})
      await db.frameMarketProduct.create({data:{id:name,projectId,avatarFrameId:frameId,creatorId,activeSubmissionId:submissionId,listed:name!=='unlisted',violationDisabled:name==='violating'}})
    }
    await db.avatarFrame.create({data:{id:'official-only',name:'official',imageUrl:'https://example.invalid/official.gif'}})
    const {getHomeMarketRecommendations}=await import('../lib/home-market-recommendations')
    const {GET}=await import('../app/api/home/market-recommendations/route')
    const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
    const mobileUser=await getMobileUserById(viewer);assert.ok(mobileUser)
    const {accessToken}=await issueMobileSession(mobileUser)
    const otherUser=await getMobileUserById(other);assert.ok(otherUser)
    const otherToken=(await issueMobileSession(otherUser)).accessToken
    server=createServer(async(req,res)=>{
      try{
        const headers=new Headers()
        for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
        const result=await GET(new Request('http://localhost'+req.url,{headers}))
        res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text())
      }catch(error){res.statusCode=500;res.end(String(error))}
    })
    server.listen(0,'127.0.0.1');await once(server,'listening')
    const address=server.address();assert.ok(address&&typeof address!=='string')
    const target='http://127.0.0.1:'+address.port+'/api/home/market-recommendations'
    const read=()=>fetch(target,{headers:{Authorization:'Bearer '+accessToken}})
    const denied=await fetch(target,{headers:{Authorization:'Bearer invalid'}});assert.equal(denied.status,401)
    const otherResult=await fetch(target,{headers:{Authorization:'Bearer '+otherToken}});assert.equal(otherResult.status,200)
    assert.ok((await otherResult.json()).items.every((x:{id:string})=>x.id.startsWith('valid-')))
    const first=await read();assert.equal(first.status,200);assert.match(first.headers.get('cache-control')||'',/private.*no-store/)
    const response=await first.json() as {items:Awaited<ReturnType<typeof getHomeMarketRecommendations>>}
    assert.equal(response.items.length,4)
    assert.equal(new Set(response.items.map(x=>x.id)).size,4)
    assert.ok(response.items.every(x=>x.id.startsWith('valid-')&&x.creatorName===owner&&x.frame.imageUrl.endsWith('.gif')))
    assert.ok(!JSON.stringify(response).includes('PRIVATE-SOURCE')&&!JSON.stringify(response).includes('secretDraft')&&!JSON.stringify(response).includes('private declaration'))
    const seen=new Set<string>()
    for(let i=0;i<8;i++)for(const item of await getHomeMarketRecommendations())seen.add(item.id)
    assert.ok(seen.size>4,'random selection not fixed to four cards')
    const revoke=response.items[0].id
    await db.frameMarketProduct.update({where:{id:revoke},data:{violationDisabled:true}})
    const second=await read();assert.equal(second.status,200)
    assert.ok(!(await second.json()).items.some((x:{id:string})=>x.id===revoke))
    await db.user.update({where:{id:owner},data:{isDeleted:true}})
    assert.deepEqual(await getHomeMarketRecommendations(),[])
    await db.user.update({where:{id:owner},data:{isDeleted:false}})
    await db.frameMarketRule.update({where:{id:rule.id},data:{enabled:false}})
    assert.deepEqual(await getHomeMarketRecommendations(),[])
    assert.equal(await db.frameMarketExchange.count(),0)
    assert.equal(await db.userAvatarFrame.count(),0)
    assert.equal(await db.pointLog.count(),0)
  }finally{
   if(server){server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()))}
   await db.$disconnect()
  }
})
