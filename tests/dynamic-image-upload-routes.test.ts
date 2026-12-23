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
const uploads: {key:string,body:Buffer,contentType:string}[]=[]
const writes:unknown[]=[]
let actor={id:'fixture-user',role:'USER',nickname:'Fixture'}
let routes:Record<string,{POST:(r:Request)=>Promise<Response>}>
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
    if(req==='@/lib/tencent-cos') return {uploadToCos:upload,deleteFromCos:async()=>undefined}
    if(req==='@/lib/auth') return {invalidateCurrentUserCache:()=>undefined}
    if(req==='@/lib/prisma') return {prisma:{user:{findUnique:async()=>null,update:(p:unknown)=>({p})},profile:{upsert:(p:unknown)=>({p})},$transaction:async(p:unknown)=>{writes.push(p)}}}
    return realLoad.call(this,req,parent,isMain)
  }
  routes={
    content:await import('../app/api/uploads/content-image/route'),
    profile:await import('../app/api/uploads/profile-image/route'),
    feedback:await import('../app/api/uploads/feedback-image/route'),
    today:await import('../app/api/uploads/today-image/route'),
  }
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
