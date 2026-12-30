import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {SignJWT} from 'jose'
import type {PrismaClient} from '@prisma/client'
import {authCookieName} from '../lib/auth-cookie'

export async function exerciseDailyMutationAdmission(db:PrismaClient,origin:string){
  const url=new URL(process.env.WEB_ACCOUNT_TEST_DATABASE_URL??'')
  assert.equal(url.hostname,'127.0.0.1')
  assert.equal(url.pathname,'/ecfc_web_account_qa')
  assert.equal(new URL(origin).hostname,'127.0.0.1')
  const rows=await db.$queryRawUnsafe<Array<{name:string}>>('SELECT DATABASE() AS name')
  assert.equal(rows[0].name,'ecfc_web_account_qa')
  const accounts=await Promise.all(Array.from({length:7},async(_,index)=>{
    const id='daily-qa-'+randomUUID()
    const u=await db.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'isolated-only',points:1000,Profile:{create:{displayName:id}}}})
    const token=await new SignJWT({id:u.id,uid:u.uid,username:u.username,nickname:u.nickname,role:u.role,sessionIssuedAtMs:Date.now()})
      .setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('10m')
      .sign(new TextEncoder().encode('isolated-real-next-account-qa-secret-20261222'))
    return {id,token,path:index%2===0?'/api/checkin':'/api/entertainment/daily-draw'}
  }))
  const send=(a:typeof accounts[number],method='POST')=>fetch(origin+a.path,{method,headers:{cookie:authCookieName+'='+a.token,'content-type':'application/json'},...(method==='POST'?{body:'{}'}:{}),signal:AbortSignal.timeout(25000)})
  // Warm both route modules before imposing the controlled contention.
  for(const a of accounts.slice(0,2)){
    const warm=await send(a)
    assert.equal(warm.status,200,await warm.text())
  }
  const blocked=accounts.slice(2,5),deferred=accounts.slice(5)
  let enter!:()=>void,release!:()=>void
  const entered=new Promise<void>(resolve=>{enter=resolve}),gate=new Promise<void>(resolve=>{release=resolve})
  const lock=db.$transaction(async tx=>{
    for(const a of blocked)await tx.$queryRawUnsafe('SELECT id FROM User WHERE id=? FOR UPDATE',a.id)
    enter();await gate
  },{timeout:15000})
  await Promise.race([entered,lock.then(()=>{throw Error('lock closed early')})])
  const inflight=blocked.map(a=>send(a))
  try{
    const deadline=Date.now()+2000
    let waiting=false
    while(Date.now()<deadline){
      const waits=await Promise.all(blocked.map(a=>db.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l ON w.REQUESTING_ENGINE_LOCK_ID=l.ENGINE_LOCK_ID WHERE l.OBJECT_SCHEMA='ecfc_web_account_qa' AND l.OBJECT_NAME='User' AND l.LOCK_DATA LIKE ?",'%'+a.id+'%')))
      if(waits.every(w=>Number(w[0]?.n)>0)){waiting=true;break}
      await new Promise(resolve=>setTimeout(resolve,25))
    }
    assert.ok(waiting,'three actual transactions must occupy shared admission before overload')
    const busy=await Promise.all(deferred.map(a=>send(a)))
    for(const response of busy){
      assert.equal(response.status,503,await response.clone().text())
      assert.equal(response.headers.get('retry-after'),'2')
      assert.equal((await response.json()).code,'DAILY_MUTATION_BUSY')
    }
    const ids=deferred.map(a=>a.id)
    assert.equal(await db.checkIn.count({where:{userId:{in:ids}}}),0)
    assert.equal(await db.entertainmentDailyDraw.count({where:{userId:{in:ids}}}),0)
    assert.equal(await db.pointLog.count({where:{userId:{in:ids}}}),0)
    assert.equal(await db.user.count({where:{id:{in:ids},points:1000}}),ids.length)
  }finally{release();await lock}
  for(const response of await Promise.all(inflight))assert.equal(response.status,200,await response.clone().text())
  for(const a of [...blocked,...deferred]){
    const initial=await send(a)
    assert.equal(initial.status,200,await initial.clone().text())
    const again=await send(a)
    assert.equal(again.status,200,await again.clone().text())
    if(a.path==='/api/checkin'){
      const record=await db.checkIn.findFirstOrThrow({where:{userId:a.id}})
      assert.equal(await db.checkIn.count({where:{userId:a.id}}),1)
      assert.equal(await db.pointLog.count({where:{businessKey:'checkin:'+record.id}}),1)
    }else{
      const record=await db.entertainmentDailyDraw.findFirstOrThrow({where:{userId:a.id}})
      assert.equal(await db.entertainmentDailyDraw.count({where:{userId:a.id}}),1)
      assert.equal(await db.pointLog.count({where:{businessKey:'entertainment-draw:'+record.id}}),1)
    }
  }
  // Actual concurrent native requests from the same identity; exercise both FK inserts and shared ledger lock.
  const originalSecret=process.env.MOBILE_ACCESS_TOKEN_SECRET
  process.env.MOBILE_ACCESS_TOKEN_SECRET='isolated-native-only-secret-20261222-abcdef'
  try {
    const {issueMobileSession}=await import('../lib/mobile-auth')
    const {generateBetaInviteCode,getBetaAccessConfig}=await import('../lib/mobile-beta')
    assert.equal((await getBetaAccessConfig(db)).betaAccessRequired,true,'test must keep native beta gate enabled')
    for(let i=0;i<3;i++){
      const id='daily-paired-native-'+randomUUID()
      const u=await db.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'isolated-only',points:1000,status:'ACTIVE',Profile:{create:{displayName:id}}}})
      const {accessToken}=await issueMobileSession({id:u.id,uid:u.uid,nickname:u.nickname,avatarUrl:null})
      // Use two actual beta activations, never bypass the native required gate.
      const {code,...invite}=generateBetaInviteCode()
      await db.betaInviteCode.create({data:{...invite,createdById:accounts[0].id,maxActivations:2}})
      const devices:Array<{installationId:string;credential:string}>=[]
      for(let device=0;device<2;device++){
        const installationId=randomUUID()
        const activated=await fetch(origin+'/api/mobile/beta/activate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code,installationId}),signal:AbortSignal.timeout(30000)})
        assert.equal(activated.status,200,await activated.clone().text())
        const {credential}=await activated.json()
        assert.equal(typeof credential,'string')
        devices.push({installationId,credential})
      }
      const sendNative=(path:string,device:typeof devices[number])=>fetch(origin+path,{method:'POST',headers:{authorization:'Bearer '+accessToken,'content-type':'application/json','X-ECFC-Client':'android','x-ecfc-beta-installation-id':device.installationId,'x-ecfc-beta-token':device.credential},body:'{}',signal:AbortSignal.timeout(30000)})
      for(let replay=0;replay<2;replay++){
        const responses=await Promise.all([sendNative('/api/checkin',devices[0]),sendNative('/api/entertainment/daily-draw',devices[1])])
        for(const response of responses)assert.equal(response.status,200,await response.clone().text())
      }
      const checkin=await db.checkIn.findFirstOrThrow({where:{userId:id}})
      const draw=await db.entertainmentDailyDraw.findFirstOrThrow({where:{userId:id}})
      assert.equal(await db.checkIn.count({where:{userId:id}}),1)
      assert.equal(await db.entertainmentDailyDraw.count({where:{userId:id}}),1)
      assert.equal(await db.pointLog.count({where:{userId:id,businessKey:'checkin:'+checkin.id}}),1)
      assert.equal(await db.pointLog.count({where:{userId:id,businessKey:'entertainment-draw:'+draw.id}}),1)
      const sum=await db.pointLog.aggregate({where:{userId:id},_sum:{points:true}})
      assert.equal((await db.user.findUniqueOrThrow({where:{id}})).points,1000+(sum._sum.points??0))
    }
  } finally { if(originalSecret===undefined)delete process.env.MOBILE_ACCESS_TOKEN_SECRET;else process.env.MOBILE_ACCESS_TOKEN_SECRET=originalSecret }
  console.info('REAL_NATIVE_PAIRED_DAILY_REWARD_CONCURRENCY_AND_LEDGER=PASS')
  console.info('REAL_DAILY_MUTATION_SHARED_ADMISSION_BUSY_NO_WRITES_RETRY_IDEMPOTENCY=PASS')
}
