import assert from 'node:assert/strict'
import Module from 'node:module'
import { before, after, test } from 'node:test'
import sharp from 'sharp'
import { storedTodayImageUrl } from '../lib/today-image-url'
import { normalizeOwnedConcertDiscussionImageUrl } from '../lib/concert-discussion'
const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
type ModuleLoader = { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
const loader=Module as unknown as ModuleLoader
const realLoad=loader._load
let persistedConfig:unknown=null
const quotaRows=new Map<string,{value:string;updatedAt:Date}>()
const siteSetting={
  findUnique:async({where}:{where:{key:string}})=>where.key==='media.dynamicImagePolicyV2'?(persistedConfig===null?null:{value:JSON.stringify(persistedConfig),updatedAt:new Date(1)}):quotaRows.get(where.key)||null,
  create:async({data}:{data:{key:string;value:string}})=>{if(quotaRows.has(data.key))throw Object.assign(new Error('duplicate'),{code:'P2002'});quotaRows.set(data.key,{value:data.value,updatedAt:new Date()})},
  updateMany:async({where,data}:{where:{key:string;updatedAt:Date};data:{value:string;updatedAt:Date}})=>{const row=quotaRows.get(where.key);if(!row||row.updatedAt.getTime()!==where.updatedAt.getTime())return {count:0};quotaRows.set(where.key,{value:data.value,updatedAt:data.updatedAt});return {count:1}},
}
const uploads: {key:string,body:Buffer,contentType:string}[]=[]
const writes:unknown[]=[]
let actor={id:'fixture-user',role:'USER',nickname:'Fixture'}
let routes:Record<string,{POST:(r:Request)=>Promise<Response>}>
let adminRoutes:Record<string,{POST:(r:Request)=>Promise<Response>}>
let frameRoute:typeof import('../app/api/admin/avatar-frames/upload/route')
let badgeRoute:typeof import('../app/api/admin/badges/motion/route')
let failStorage=false
const guard=async()=>({user:actor})
const upload=async(p:{key:string,body:Buffer,contentType:string})=>{
  if(failStorage)throw Error('synthetic storage error')
  uploads.push({...p,body:Buffer.from(p.body)})
  return 'https://media.fixture.invalid/'+p.key
}
class StorageError extends Error {detail='fixture'}
before(async()=>{
  loader._load=function(req:string,parent?:unknown,isMain?:boolean){
    if(req==='@/lib/security') return {requireUser:guard,requireRequestUser:guard,requireAdmin:async()=>actor.role==='USER'?{user:null,response:new Response(null,{status:403})}:guard(),rejectInvalidRequestOrigin:()=>null,enforceApiRateLimit:async()=>null}
    if(req==='@/lib/images') return {publicImageUrl:(x:string)=>x}
    if(req==='@/lib/site-media-storage') return {uploadSiteImage:upload,SiteMediaStorageError:StorageError}
    if(req==='@/lib/tencent-cos') return {uploadToCos:upload,deleteFromCos:async()=>undefined,getCosUrl:(key:string)=>'https://media.fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture'}
    if(req==='@/lib/auth') return {invalidateCurrentUserCache:()=>undefined}
    if(req==='@/lib/prisma') return {prisma:{siteSetting,user:{findUnique:async()=>null,update:(p:unknown)=>({p})},profile:{upsert:(p:unknown)=>({p})},$transaction:async(p:unknown)=>{writes.push(p)}}}
    return realLoad.call(this,req,parent,isMain)
  }
  routes={
    content:await import('../app/api/uploads/content-image/route'),
    profile:await import('../app/api/uploads/profile-image/route'),
    feedback:await import('../app/api/uploads/feedback-image/route'),
    today:await import('../app/api/uploads/today-image/route'),
  }
  adminRoutes={site:await import('../app/api/uploads/site-image/route'),activity:await import('../app/api/uploads/activity-image/route'),angel:await import('../app/api/admin/angel-gift/visual-image/route'),hero:await import('../app/api/uploads/hero-media/route')}
  frameRoute=await import('../app/api/admin/avatar-frames/upload/route')
  badgeRoute=await import('../app/api/admin/badges/motion/route')
})
after(()=>{loader._load=realLoad})
async function send(route:string,bytes:Buffer,name:string,mime:string,kind='avatar',query=''){
  const fd=new FormData(); fd.append('file',new File([new Uint8Array(bytes)],name,{type:mime})); fd.append('kind',kind)
  return routes[route].POST(new Request('https://ecfc.invalid/api/uploads/'+route+'-image'+query,{method:'POST',body:fd}))
}
test('four real route handlers reject ordinary real GIF including JPEG MIME disguise before storage and database writes',async()=>{
  actor={...actor,role:'USER'}
  for(const route of Object.keys(routes)){
    for(const [name,mime] of [['raw.gif','image/gif'],['disguise.jpg','image/jpeg']]){
      const response=await send(route,gif,name,mime)
      assert.equal(response.status,403,route+': '+await response.text())
    }
  }
  assert.equal(uploads.length,0)
  assert.equal(writes.length,0)
  assert.equal((await send('today',gif,'raw.gif','image/gif','avatar','?scope=admin')).status,403)
})
test('four real routes accept administrator GIF unchanged into one correctly labelled object',async()=>{
  actor={...actor,role:'ADMIN'}
  for(const route of Object.keys(routes)){
    const previous=uploads.length
    const response=await send(route,gif,'raw.gif','image/gif')
    const json=await response.json()
    assert.equal(response.status,200,route+': '+JSON.stringify(json))
    assert.equal(json.mimeType,'image/gif')
    assert.equal(uploads.length,previous+1)
    assert.equal(uploads.at(-1)?.contentType,'image/gif')
    assert.deepEqual(uploads.at(-1)?.body,gif)
    assert.match(uploads.at(-1)!.key,/\/motion-original\.gif$/)
    assert.match(json.url,/\/motion-original\.gif$/)
  }
  assert.equal(writes.length,1)
  const resp=await send('profile',gif,'raw.gif','image/gif','background')
  assert.equal(resp.status,200)
  assert.match(uploads.at(-1)!.key,/^profiles\/fixture-user\/background-/)
  assert.equal(writes.length,2)
})
test('static images still use real legacy WebP variants and normal profile writes for ordinary users',async()=>{
  actor={...actor,role:'USER'}
  const png=await sharp({create:{width:10,height:10,channels:4,background:{r:50,g:70,b:90,alpha:0.8}}}).png().toBuffer()
  for(const route of Object.keys(routes)){
    const old=uploads.length
    const response=await send(route,png,'plain.png','image/png')
    const json=await response.json()
    assert.equal(response.status,200,route+': '+JSON.stringify(json))
    assert.equal(json.mimeType,'image/webp')
    const newOutputs=uploads.slice(old)
    assert.ok(newOutputs.some(x=>x.key.endsWith('/source.webp')&&x.contentType==='image/webp'))
    assert.ok(newOutputs.every(x=>!x.key.endsWith('/motion-original.gif')))
  }
})
test('admin storage failure returns a failure, never updates profile',async()=>{
  actor={...actor,role:'ADMIN'};failStorage=true
  const old=writes.length
  for(const route of Object.keys(routes)) assert.equal((await send(route,gif,'raw.gif','image/gif')).status,502,route)
  assert.equal(writes.length,old)
  failStorage=false
})

test('new GIF URLs retain exact source-family and owner restrictions',()=>{
  const id='11111111-1111-4111-8111-111111111111';const host='https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com'
  for(const source of ['source.webp','motion-original.gif']){
    const today=host+'/today/fixture-user/'+id+'/'+source
    assert.equal(storedTodayImageUrl(today,'fixture-user'),today)
    assert.equal(storedTodayImageUrl(today,'wrong-owner'),null)
    const content=host+'/content/fixture-user/'+id+'/'+source
    assert.equal(normalizeOwnedConcertDiscussionImageUrl(content,'fixture-user'),content)
    assert.equal(normalizeOwnedConcertDiscussionImageUrl(content,'wrong-owner'),null)
  }
  assert.equal(storedTodayImageUrl(host+'/today/fixture-user/'+id+'/other.gif','fixture-user'),null)
  assert.equal(normalizeOwnedConcertDiscussionImageUrl(host+'/content/fixture-user/'+id+'/other.gif','fixture-user'),null)
  assert.equal(normalizeOwnedConcertDiscussionImageUrl('https://example.invalid/content/fixture-user/'+id+'/motion-original.gif','fixture-user'),null)
})
test('strict GIF structure rejects appended payload even if decoder can read the first animation',async()=>{
  actor={...actor,role:'ADMIN'}
  const malformed=Buffer.concat([gif,Buffer.from('synthetic-tail;')])
  const before=uploads.length
  for(const route of Object.keys(routes)){
    const response=await send(route,malformed,'raw.gif','image/gif')
    assert.equal(response.status,400,route)
  }
  assert.equal(uploads.length,before)
})
test('configured user and group grants enforce quota before uploads, admin bypasses ordinary caps',async()=>{
  const {defaultDynamicImageConfig}=await import('../lib/dynamic-image-config')
  const defaults=defaultDynamicImageConfig()
  persistedConfig={...defaults,policy:{enabled:true,ordinaryUploadsEnabled:true,grants:[
    {module:'avatar',userIds:['fixture-user']},{module:'today-image',groupIds:['g']},{module:'content-image',allUsers:true}
  ]},groups:[{id:'g',name:'Fixture group',userIds:['fixture-user']}],limits:{
    ...defaults.limits,avatar:{...defaults.limits.avatar,dailyCount:1}
  }}
  actor={...actor,role:'USER'}
  const count=uploads.length
  assert.equal((await send('profile',gif,'raw.gif','image/gif')).status,200)
  assert.equal(uploads.length,count+1)
  const second=await send('profile',gif,'raw.gif','image/gif')
  assert.equal(second.status,429);assert.equal((await second.json()).code,'DYNAMIC_DAILY_COUNT')
  assert.equal((await send('profile',gif,'raw.gif','image/gif','background')).status,403)
  assert.equal((await send('feedback',gif,'raw.gif','image/gif')).status,403)
  assert.equal((await send('content',gif,'raw.gif','image/gif')).status,403)
  assert.equal((await send('today',gif,'raw.gif','image/gif')).status,200)
  actor={...actor,id:'unlisted-user'}
  assert.equal((await send('today',gif,'raw.gif','image/gif')).status,403)
  actor={...actor,id:'fixture-user',role:'ADMIN'}
  assert.equal((await send('profile',gif,'raw.gif','image/gif')).status,200)
  assert.equal(uploads.length,count+3)
  persistedConfig=null
})
test('ordinary actual animation frame limits reject before COS, static config unavailable distinct from static upload',async()=>{
  const {defaultDynamicImageConfig}=await import('../lib/dynamic-image-config')
  const defaults=defaultDynamicImageConfig()
  persistedConfig={...defaults,policy:{enabled:true,ordinaryUploadsEnabled:true,grants:[{module:'feedback',allUsers:true}]},limits:{...defaults.limits,feedback:{...defaults.limits.feedback,maxFrames:1}}}
  actor={...actor,role:'USER'}
  const before=uploads.length
  const response=await send('feedback',gif,'raw.gif','image/gif')
  assert.equal(response.status,413);assert.equal((await response.json()).code,'DYNAMIC_MAX_FRAMES')
  assert.equal(uploads.length,before)
  persistedConfig={garbage:true}
  const denied=await send('today',gif,'raw.gif','image/gif');assert.equal(denied.status,503)
  const png=await sharp({create:{width:1,height:1,channels:3,background:'red'}}).png().toBuffer()
  assert.equal((await send('today',png,'static.png','image/png')).status,200)
  persistedConfig=null
})
async function sendAdmin(route:string,bytes:Buffer,mime='image/gif',kind='media'){
  const fd=new FormData();fd.append('file',new File([new Uint8Array(bytes)],'fixture.'+(mime==='image/gif'?'gif':'png'),{type:mime}))
  fd.append('kind',kind);fd.append('scope','home')
  return adminRoutes[route].POST(new Request('https://ecfc.invalid/api/uploads/'+route+'-image',{method:'POST',body:fd}))
}
test('additional admin media uploaders store GIF exactly, ordinary cannot reach endpoints and global disable applies',async()=>{
  actor={id:'fixture-admin',role:'ADMIN',nickname:'Fixture'}
  persistedConfig=null
  for(const route of Object.keys(adminRoutes)){
    const previous=uploads.length
    const response=await sendAdmin(route,gif)
    const json=await response.json();assert.equal(response.status,200,route+JSON.stringify(json))
    const added=uploads.slice(previous)
    assert.equal(added.length,route==='hero'?2:1,route)
    for(const object of added){assert.deepEqual(object.body,gif);assert.equal(object.contentType,'image/gif');assert.match(object.key,/\.gif$/)}
    assert.equal(json.mimeType||json.contentType,'image/gif')
  }
  const {defaultDynamicImageConfig}=await import('../lib/dynamic-image-config')
  const defaults=defaultDynamicImageConfig()
  persistedConfig={...defaults,policy:{...defaults.policy,enabled:false}}
  const before=uploads.length
  for(const route of Object.keys(adminRoutes)){const r=await sendAdmin(route,gif);assert.equal(r.status,403,route)}
  assert.equal(uploads.length,before)
  persistedConfig=null
  actor={...actor,role:'USER'}
  for(const route of Object.keys(adminRoutes))assert.equal((await sendAdmin(route,gif)).status,403,route)
  assert.equal(uploads.length,before)
})
test('administrator static media still uses WebP and GIF is rejected as video poster',async()=>{
  actor={...actor,role:'ADMIN'}
  const png=await sharp({create:{width:8,height:8,channels:4,background:{r:30,g:80,b:160,alpha:0.6}}}).png().toBuffer()
  for(const route of Object.keys(adminRoutes)){
    const previous=uploads.length
    const r=await sendAdmin(route,png,'image/png')
    assert.equal(r.status,200,route+await r.text())
    assert.ok(uploads.slice(previous).some(x=>x.key.endsWith('/source.webp')&&x.contentType==='image/webp'),route)
  }
  const before=uploads.length
  assert.equal((await sendAdmin('hero',gif,'image/gif','poster')).status,400)
  assert.equal(uploads.length,before)
})
test('activity GIF storage URL and topic poster source validation preserve exact new resource',async()=>{
  const {storedActivityImageUrl}=await import('../lib/activity-image-url')
  const {topicActivityPosterBackgroundPath}=await import('../lib/topic-activity-poster-background')
  const id='11111111-1111-4111-8111-111111111111'
  const host='https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com'
  for(const name of ['source.webp','motion-original.gif']){
    const url=host+'/activities/'+id+'/'+name
    assert.equal(storedActivityImageUrl(url),url)
    assert.equal(topicActivityPosterBackgroundPath(url),'/cos/activities/'+id+'/'+name)
  }
  assert.equal(storedActivityImageUrl(host+'/activities/'+id+'/unauthorized.gif'),null)
  assert.equal(topicActivityPosterBackgroundPath(host+'/activities/'+id+'/unauthorized.gif'),null)
})
test('administrator avatar frame GIF requires transparency each frame and obtains owner/key bound receipt; PNG particle remains separate',async()=>{
  const oldSecret=process.env.JWT_SECRET
  process.env.JWT_SECRET='isolated-dynamic-gif-frame-test-secret-only-not-production'
  try{
    actor={id:'frame-fixture-admin',role:'ADMIN',nickname:'Fixture'}
    const trueGif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024401003b','hex')
    const sendFrame=async(bytes:Buffer,type:string,purpose='frame')=>{
      const fd=new FormData();fd.append('file',new File([new Uint8Array(bytes)],'fixture.'+(type==='image/gif'?'gif':'png'),{type}));fd.append('purpose',purpose)
      return frameRoute.POST(new Request('https://fixture.test/api/admin/avatar-frames/upload',{method:'POST',body:fd}))
    }
    const previous=uploads.length
    const valid=await sendFrame(trueGif,'image/gif');const result=await valid.json()
    assert.equal(valid.status,200,JSON.stringify(result))
    assert.deepEqual(uploads.at(-1)?.body,trueGif);assert.equal(uploads.at(-1)?.contentType,'image/gif')
    const {verifyAvatarFrameGifReceipt}=await import('../lib/avatar-frame-gif-receipt')
    assert.equal(verifyAvatarFrameGifReceipt(result.motionReceipt,{owner:actor.id,key:result.storageKey,url:result.imageUrl}),true)
    assert.equal(verifyAvatarFrameGifReceipt(result.motionReceipt,{owner:'other-admin',key:result.storageKey,url:result.imageUrl}),false)
    assert.equal(verifyAvatarFrameGifReceipt(result.motionReceipt,{owner:actor.id,key:result.storageKey,url:'https://untrusted.invalid/'+result.storageKey}),false)
    assert.equal((await sendFrame(gif,'image/gif')).status,422) // second frame fully opaque
    assert.equal((await sendFrame(trueGif,'image/gif','particle')).status,415)
    assert.equal(uploads.length,previous+1)
    const png=await sharp({create:{width:128,height:128,channels:4,background:{r:12,g:34,b:56,alpha:0.3}}}).png().toBuffer()
    const pngResponse=await sendFrame(png,'image/png','particle');assert.equal(pngResponse.status,200)
    assert.equal(uploads.at(-1)?.contentType,'image/png');assert.deepEqual(uploads.at(-1)?.body,png)
  }finally{if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret}
})
test('dynamic global switch denies new badge job before any spool or database exhibit mutation',async()=>{
  const old=process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED;process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED='1'
  const {defaultDynamicImageConfig}=await import('../lib/dynamic-image-config')
  const d=defaultDynamicImageConfig()
  persistedConfig={...d,policy:{...d.policy,enabled:false}}
  actor={id:'badge-fixture-admin',role:'ADMIN',nickname:'Fixture'}
  try{
    const pre=uploads.length
    const response=await badgeRoute.POST(new Request('https://fixture.test/api/admin/badges/motion?badgeId=synthetic',{method:'POST',headers:{'content-type':'image/gif'},body:new Uint8Array(gif)}))
    assert.equal(response.status,403);assert.equal((await response.json()).code,'DYNAMIC_UPLOAD_FORBIDDEN')
    assert.equal(uploads.length,pre)
  }finally{persistedConfig=null;if(old===undefined)delete process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED;else process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED=old}
})
