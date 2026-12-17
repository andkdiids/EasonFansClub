import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawn, type ChildProcess} from 'node:child_process'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {once} from 'node:events'
import test from 'node:test'
import {PrismaClient} from '@prisma/client'

const builtRuntime=process.env.REDEMPTION_COMBINED_BUILT_RUNTIME_QA==='1'
const url=process.env.REDEMPTION_QA_DATABASE_URL
if(url){
  const p=new URL(url)
  assert.ok(p.hostname==='127.0.0.1' && ['/combined_packet_qa','/redemption_center_qa'].includes(p.pathname),'Refusing non-isolated MySQL')
  process.env.DATABASE_URL=url
}
test('authenticated loopback HTTP: lost response, owner-only recovery and independent switch-off', {skip:!url,timeout:110_000},async()=>{
  if(!url)throw new Error('Missing dedicated database')
  Object.assign(process.env,{
    NODE_ENV:'production',
    REDEMPTION_PACKET_SECRET:'combined-qa-isolated-packet-secret',
    MOBILE_ACCESS_TOKEN_SECRET:'combined-qa-isolated-access-signature-secret',
    AUTH_SECRET:'combined-qa-isolated-website-cookie-secret',JWT_SECRET:'combined-qa-isolated-website-cookie-secret',
    REDEMPTION_PACKET_COMBINED_DRAFTS:'1',REDEMPTION_PACKET_COMBINED_ROLLOUT:'combined-reader-v1',
    REDEMPTION_PACKET_COMBINED_CLAIMS:'1',REDEMPTION_PACKET_COMBINED_PUBLISH:'1',
  })
  delete process.env.REDEMPTION_PACKET_COMBINED_QA
  const db=new PrismaClient({datasources:{db:{url}}})
  const routes=await import('../app/api/redemption-codes/packets/route')
  const packets=await import('../lib/redemption-packets')
  const {issueMobileSession}=await import('../lib/mobile-auth')
  const {authCookieName,createSessionToken}=await import('../lib/auth')
  const id='http-combined-'+randomUUID()
  const users:string[]=[], packetIds:string[]=[]
  const make=async(suffix:string)=>{
    const name=id+suffix
    const u=await db.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',points:0,status:'ACTIVE',Profile:{create:{displayName:name}}}})
    users.push(u.id)
    return u
  }
  let origin=''
  let drop=false
  let claimWrites=0
  let upstream=''
  let worker:ChildProcess|undefined
  const lifecycleLogs:string[]=[]
  async function stopBuilt() {
    const child=worker
    worker=undefined
    if(!child || child.exitCode!==null)return
    const done=once(child,'exit')
    child.kill()
    await done
  }
  async function startBuilt() {
    if(!builtRuntime)return
    await stopBuilt()
    const socket=createServer()
    socket.listen(0,'127.0.0.1')
    await once(socket,'listening')
    const allocated=socket.address()
    assert.ok(allocated&&typeof allocated!=='string')
    await new Promise<void>((resolve,reject)=>socket.close(err=>err?reject(err):resolve()))
    upstream='http://127.0.0.1:'+allocated.port
    const cli=createRequire(import.meta.url).resolve('next/dist/bin/next')
    const child=spawn(process.execPath,[cli,'start','--hostname','127.0.0.1','--port',String(allocated.port)],{
      env:process.env,stdio:['ignore','pipe','pipe'],windowsHide:true,
    })
    worker=child
    child.stdout?.on('data',value=>{lifecycleLogs.push(String(value).slice(0,1000));if(lifecycleLogs.length>20)lifecycleLogs.shift()})
    child.stderr?.on('data',value=>{lifecycleLogs.push(String(value).slice(0,1000));if(lifecycleLogs.length>20)lifecycleLogs.shift()})
    for(let attempt=0;attempt<100;attempt++){
      if(child.exitCode!==null)throw new Error('Next staging process exited: '+lifecycleLogs.join(''))
      const ready=await fetch(upstream+'/api/health/live',{signal:AbortSignal.timeout(1000)}).catch(()=>null)
      if(ready?.ok)return
      await new Promise(resolve=>setTimeout(resolve,300))
    }
    throw new Error('Next staging process did not become ready: '+lifecycleLogs.join(''))
  }
  const server=createServer(async(req,res)=>{
    try{
      if(req.method!=='POST'||req.url!=='/api/redemption-codes/packets'){res.writeHead(404).end();return}
      const pieces:Buffer[]=[]
      for await(const piece of req) pieces.push(Buffer.from(piece))
      const body=Buffer.concat(pieces).toString('utf8')
      const parsed=JSON.parse(body)
      if(parsed.action==='CLAIM')claimWrites++
      const headers=new Headers()
      for(const [key,value] of Object.entries(req.headers))if(typeof value==='string')headers.set(key,value)
      if(builtRuntime){
        headers.set('host',new URL(upstream).host)
        headers.set('origin',upstream)
        headers.set('sec-fetch-site','same-origin')
      }
      const response=builtRuntime
        ? await fetch(upstream+req.url,{method:'POST',headers,body,redirect:'manual'})
        : await routes.POST(new Request(origin+req.url,{method:'POST',headers,body}))
      if(drop && parsed.action==='CLAIM' && response.status===200){drop=false;res.destroy();return}
      response.headers.forEach((v,k)=>res.setHeader(k,v))
      res.writeHead(response.status).end(await response.text())
    }catch{res.writeHead(500).end()}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const binding=server.address()
  assert.ok(binding&&typeof binding!=='string')
  origin='http://127.0.0.1:'+binding.port
  const request=(body:unknown,token?:string)=>fetch(origin+'/api/redemption-codes/packets',{
    method:'POST',headers:{'content-type':'application/json',origin,...(token?(builtRuntime?{cookie:authCookieName+'='+token}:{authorization:'Bearer '+token}):{})},body:JSON.stringify(body),
  })
  try{
    const [owner,stranger]=await Promise.all([make('one'),make('two')])
    const issue=(who:typeof owner)=>builtRuntime?createSessionToken(who):issueMobileSession(who).then(row=>row.accessToken)
    const [main,other]=await Promise.all([issue(owner),issue(stranger)])
    for (const name of ['ROLLOUT','DRAFTS','CLAIMS','PUBLISH']) delete process.env['REDEMPTION_PACKET_COMBINED_'+name]
    const draft=await packets.createPacket(owner.id,{name:'HTTP fixture',password:id,expiryMode:'UNTIL_SOLD_OUT',totalSlots:3,perUser:2,allowEarlyEnd:true,
      reward:{type:'COMBINED_V1',budget:81,groups:[{key:'h',name:'HTTP fixture',count:3,points:27,lucky:true,bonuses:[]}]}})
    packetIds.push(draft.id)
    assert.equal((await db.redemptionPacket.findUniqueOrThrow({where:{id:draft.id}})).status,'COMBINED_DRAFT')
    assert.equal(await db.redemptionPacketDistribution.count({where:{packetId:draft.id}}),0)
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:draft.id}}),0)
    await assert.rejects(packets.transitionPacket(owner.id,draft.id,'PUBLISH'))
    Object.assign(process.env,{
      REDEMPTION_PACKET_COMBINED_DRAFTS:'1',REDEMPTION_PACKET_COMBINED_ROLLOUT:'combined-reader-v1',
      REDEMPTION_PACKET_COMBINED_CLAIMS:'1',REDEMPTION_PACKET_COMBINED_PUBLISH:'1',
    })
    await packets.transitionPacket(owner.id,draft.id,'PUBLISH')
    delete process.env.REDEMPTION_PACKET_COMBINED_PUBLISH
    await startBuilt()
    const protocol='COMBINED_RECEIPT_V1'
    const requestKey=randomUUID()
    const common={password:id,packetId:draft.id,requestKey,protocol}
    assert.equal((await request({...common,action:'COMBINED_STATUS'},'invalid-fixture-token')).status,401)
    drop=true
    const delivery=await request({...common,action:'CLAIM'},main).catch(()=>null)
    assert.ok(delivery===null,delivery?('expected disconnected response; got '+delivery.status+' '+await delivery.text()):'')
    assert.equal(claimWrites,1)
    const recovery=await request({...common,action:'COMBINED_STATUS'},main)
    assert.equal(recovery.status,200)
    const found=await recovery.json()
    assert.equal(found.receipt.pointsAmount,27)
    assert.equal(found.receipt.status,'GRANTED')
    assert.equal((await (await request({...common,action:'COMBINED_STATUS'},other)).json()).receipt,null)
    delete process.env.REDEMPTION_PACKET_COMBINED_CLAIMS
    await startBuilt()
    const denied=await request({...common,action:'CLAIM',requestKey:randomUUID(),previousReceiptId:found.receipt.id},main)
    assert.equal(denied.status,409)
    const still=await (await request({...common,action:'COMBINED_STATUS'},main)).json()
    assert.equal(still.receipt.id,found.receipt.id)
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:draft.id}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,27)
  }finally{
    await stopBuilt()
    await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()))
    await db.redemptionPacketFailure.deleteMany({where:{packetId:{in:packetIds}}})
    await db.redemptionPacketClaim.deleteMany({where:{packetId:{in:packetIds}}})
    await db.redemptionPacket.deleteMany({where:{id:{in:packetIds}}})
    await db.user.deleteMany({where:{id:{in:users}}})
    await db.$disconnect()
  }
})
