import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {guardedVideoShareCardPath,fetchGuardedVideoShareCardPng} from '@/lib/guarded-share-card-preview'
const hash='a'.repeat(64),post='fixture-public-post'
const path='/api/posts/'+post+'/share-card?video-card='+hash
test('guarded video card URL is bound to the current post, hash and same-site application endpoint',()=>{
  for(const host of ['ecfc.fans','www.ecfc.fans']) assert.equal(guardedVideoShareCardPath('https://'+host+path,post,hash),path)
  assert.equal(guardedVideoShareCardPath('https://media.ecfc.fans/media/cover.png',post,hash),null)
  for(const value of ['https://evil.invalid'+path,'https://media.ecfc.fans'+path,'http://ecfc.fans'+path,'https://ecfc.fans:444'+path,'https://ecfc.fans'+path+'&extra=1','https://ecfc.fans'+path+'&video-card='+hash,'https://ecfc.fans'+path+'#x','https://ecfc.fans'+path.replace(post,'other')]){
    assert.throws(()=>guardedVideoShareCardPath(value,post,hash),/VIDEO_SHARE_CARD_URL_INVALID/)
  }
  assert.throws(()=>guardedVideoShareCardPath('https://ecfc.fans'+path,post,'b'.repeat(64)),/VIDEO_SHARE_CARD_URL_INVALID/)
})
test('same-origin download preserves exact selected-cover PNG bytes, validates size, dimensions, MIME and rejects stale view', async()=>{
 const png=await sharp({create:{width:1080,height:890,channels:3,background:'#b32432'}}).png().toBuffer()
 const response=(body:Buffer=png,mime='image/png')=>new Response(new Uint8Array(body),{headers:{'Content-Type':mime,'Content-Length':String(body.length)}})
 const blob=await fetchGuardedVideoShareCardPng(path,890,(async(input,init)=>{
   assert.equal(input,path); assert.equal(init?.credentials,'same-origin'); assert.equal(init?.mode,'same-origin')
   assert.equal(init?.cache,'no-store'); assert.equal(init?.redirect,'error')
   return response()
 }) as typeof fetch)
 assert.deepEqual(Buffer.from(await blob.arrayBuffer()),png)
 await assert.rejects(fetchGuardedVideoShareCardPng(path,890,(async()=>new Response('stale',{status:409})) as typeof fetch),/HTTP_409/)
 await assert.rejects(fetchGuardedVideoShareCardPng(path,890,(async()=>response(png,'text/html')) as typeof fetch),/MIME_INVALID/)
 await assert.rejects(fetchGuardedVideoShareCardPng(path,891,(async()=>response()) as typeof fetch),/PNG_INVALID/)
 await assert.rejects(fetchGuardedVideoShareCardPng(path,890,(async()=>response(Buffer.alloc(100))) as typeof fetch),/PNG_INVALID/)
 await assert.rejects(fetchGuardedVideoShareCardPng(path,890,(async()=>new Response(new Uint8Array(png),{headers:{'Content-Type':'image/png','Content-Length':'8388609'}})) as typeof fetch),/SIZE_INVALID/)
})
