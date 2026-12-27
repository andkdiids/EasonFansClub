import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'

const url=process.env.AVATAR_FRAME_SERIES_QA_URL
const enabled=process.env.AVATAR_FRAME_SERIES_QA==='1'
test('real isolated MySQL series configuration, authenticated choices, ledger and owner isolation',{skip:!enabled,timeout:180000},async()=>{
  assert.ok(url)
  const parsed=new URL(url)
  assert.equal(parsed.hostname,'127.0.0.1')
  assert.equal(parsed.pathname,'/ecfc_frame_series_qa')
  assert.equal(process.env.DATABASE_URL,url)
  const db=new PrismaClient({datasourceUrl:url})
  const {configureAvatarFrameSeries,visibleSeriesOffers}=await import('../lib/avatar-frame-series')
  const {claimOfficialAvatarFrame}=await import('../lib/official-frame-claim')
  const {grantAvatarFrameWithDb}=await import('../lib/avatar-frame-service')
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  const tag=randomUUID().replaceAll('-','')
  const origin='http://127.0.0.1:32219'
  const user=async(label:string,role:'USER'|'SUPER_ADMIN'='USER',points=100)=>db.user.create({data:{username:tag+label,usernameNormalized:tag+label,nickname:label,passwordHash:'fixture-only',role,points,Profile:{create:{displayName:label}}}})
  const [admin,buyer,other,legacy,conflict,poor,ordinary]=await Promise.all([user('admin','SUPER_ADMIN'),user('buyer'),user('other'),user('legacy'),user('conflict'),user('poor','USER',0),user('ordinary')])
  const fee=20
  const paid={mode:'POINTS',rotation:'ALL',visible:true,enabled:true,conditions:[],eligibility:{},claims:{},points:fee}
  const free={mode:'FREE',rotation:'ALL',visible:true,enabled:true,conditions:[],eligibility:{},claims:{}}
  const conditional={mode:'CONDITIONAL_CLAIM',rotation:'ALL',visible:true,enabled:true,conditions:[{kind:'CHECKIN_TOTAL',count:1}],eligibility:{},claims:{}}
  const frame=async(label:string,offer:Prisma.InputJsonValue=free)=>db.avatarFrame.create({data:{name:tag+label,imageUrl:'https://example.invalid/frame.png',officialOffer:offer}})
  const [a,b,c,d,e,f,g,h]=await Promise.all([frame('a',paid),frame('b',paid),frame('legacy'),frame('new'),frame('conflict1'),frame('conflict2'),frame('ordinary'),frame('conditional',conditional)])
  const grant=async(userId:string,avatarFrameId:string,sourceType='ADMIN_GRANT')=>grantAvatarFrameWithDb(db,{userId,avatarFrameId,sourceType,idempotencyScope:'test:'+sourceType})
  await grant(legacy.id,c.id);await grant(conflict.id,e.id);await grant(conflict.id,f.id)
  const headers=async(u:typeof buyer)=>({Cookie:authCookieName+'='+await createSessionToken(u),Origin:origin,'Content-Type':'application/json'})
  const adminHeaders=await headers(admin),buyerHeaders=await headers(buyer),otherHeaders=await headers(other),poorHeaders=await headers(poor)
  const api='/api/admin/avatar-frames/series'
  const post=async(path:string,body:unknown,auth:Record<string,string>)=>fetch(origin+path,{method:'POST',headers:auth,body:JSON.stringify(body)})
  const initial={name:'微信群系列',appendFrameIds:[a.id,b.id,c.id]}
  try {
    assert.equal((await fetch(origin+api)).status,401)
    assert.equal((await post(api,initial,buyerHeaders)).status,403)
    const created=await post(api,initial,adminHeaders)
    assert.equal(created.status,200,await created.clone().text())
    const series=(await created.json()).series as {id:string;version:number}
    assert.equal(series.version,1)
    assert.equal((await post(api,{name:'历史冲突',appendFrameIds:[e.id,f.id]},adminHeaders)).status,409)
    assert.equal(await db.avatarFrame.count({where:{id:{in:[e.id,f.id]},seriesId:null}}),2)
    const claim=(id:string,auth:Record<string,string>,confirmation=true,points?:number,version=series.version)=>post('/api/avatar-frames/'+id+'/claim',{...(points!==undefined?{expectedPoints:points}:{}),...(confirmation?{seriesConfirmation:{seriesId:series.id,version}}:{})},auth)
    assert.equal((await claim(a.id,buyerHeaders,false,fee)).status,409)
    assert.equal((await claim(a.id,buyerHeaders,true,fee+1)).status,409)
    assert.equal(await db.avatarFrameSeriesChoice.count({where:{userId:buyer.id}}),0)
    assert.equal((await claim(a.id,poorHeaders,true,fee)).status,409)
    assert.equal(await db.avatarFrameSeriesChoice.count({where:{userId:poor.id}}),0)
    const responses=await Promise.all([claim(a.id,buyerHeaders,true,fee),claim(b.id,buyerHeaders,true,fee),claim(a.id,buyerHeaders,true,fee),claim(b.id,buyerHeaders,true,fee)])
    assert.equal(responses.filter(r=>r.status===200).length,2)
    assert.equal(responses.filter(r=>r.status===409).length,2)
    const chosen=await db.avatarFrameSeriesChoice.findUniqueOrThrow({where:{userId_seriesId:{userId:buyer.id,seriesId:series.id}}})
    const alternative=chosen.avatarFrameId===a.id?b.id:a.id
    const [record]=await db.userAvatarFrame.findMany({where:{userId:buyer.id}})
    assert.equal(record.avatarFrameId,chosen.avatarFrameId)
    assert.equal(await db.userAvatarFrame.count({where:{userId:buyer.id}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:buyer.id}})).points,100-fee)
    assert.equal(await db.pointLog.count({where:{userId:buyer.id,action:'AVATAR_FRAME_PURCHASE',points:-fee}}),1)
    const again=await claim(chosen.avatarFrameId,buyerHeaders,true,fee)
    assert.equal(again.status,200)
    assert.equal((await again.json()).recordId,record.id)
    assert.equal((await claim(alternative,buyerHeaders,true,fee)).status,409)
    const old=await db.userAvatarFrame.findFirstOrThrow({where:{userId:legacy.id,avatarFrameId:c.id}})
    const oldReplay=await claimOfficialAvatarFrame({userId:legacy.id,frameId:c.id,trigger:'manual'},{db})
    assert.equal(oldReplay.created,false);assert.equal(oldReplay.recordId,old.id)
    await assert.rejects(claimOfficialAvatarFrame({userId:legacy.id,frameId:a.id,trigger:'manual',expectedPoints:fee,seriesConfirmation:{seriesId:series.id,version:1}},{db}),/SERIES_ALREADY_CHOSEN/)
    for(const source of ['ADMIN_GRANT','ACTIVITY','REDEMPTION_CODE','MARKET','CREATOR','OFFICIAL'])
      await assert.rejects(grant(other.id,a.id,source),/SERIES_MANUAL_ONLY/)
    await assert.rejects(claimOfficialAvatarFrame({userId:other.id,frameId:a.id,trigger:'automatic'},{db}),/SERIES_MANUAL_ONLY/)
    const append=await post(api,{seriesId:series.id,version:1,name:'微信群系列',appendFrameIds:[d.id,h.id]},adminHeaders)
    assert.equal(append.status,200,await append.clone().text())
    const updated=(await append.json()).series as {id:string;version:number}
    assert.equal(updated.version,2)
    const visible=async(userId:string)=>db.avatarFrame.findMany({where:{seriesId:series.id,AND:[visibleSeriesOffers(userId)]},select:{id:true}})
    assert.deepEqual((await visible(buyer.id)).map(r=>r.id),[chosen.avatarFrameId])
    assert.deepEqual((await visible(legacy.id)).map(r=>r.id),[c.id])
    assert.equal((await visible(other.id)).length,5)
    assert.equal((await claim(d.id,otherHeaders,true,undefined,1)).status,409)
    assert.equal((await claim(h.id,otherHeaders,true,undefined,2)).status,403)
    assert.equal(await db.avatarFrameSeriesChoice.count({where:{userId:other.id}}),0)
    assert.equal((await claim(d.id,otherHeaders,true,undefined,2)).status,200)
    assert.equal(await db.userAvatarFrame.count({where:{userId:other.id,avatarFrameId:d.id}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:other.id}})).points,100)
    assert.equal((await claimOfficialAvatarFrame({userId:ordinary.id,frameId:g.id,trigger:'manual'},{db})).created,true)
    assert.equal(await db.avatarFrameSeriesChoice.count({where:{userId:ordinary.id}}),0)
    assert.equal(await db.userAvatarFrame.count({where:{userId:buyer.id}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:buyer.id}})).points,80)
  }finally { await db.$disconnect() }
})
