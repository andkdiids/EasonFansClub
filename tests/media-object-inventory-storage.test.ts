import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import type { MediaUploadObservation } from '../lib/media-object-inventory'

test('server storage receipt only follows an acknowledged successful PUT of exact bytes',async()=>{
  const original=(Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown})._load
  const names={
    TENCENT_COS_SECRET_ID:'isolated-fake-id',TENCENT_COS_SECRET_KEY:'isolated-fake-key',
    TENCENT_COS_BUCKET:'fixture-1234567890',TENCENT_COS_REGION:'ap-test',
  } as Record<string,string>
  let unblock!:()=>void,called=false,fail=false
  const gate=new Promise<void>(resolve=>{unblock=resolve})
  let storage:typeof import('../lib/site-media-storage')
  try{
    ;(Module as unknown as {_load:typeof original})._load=function(request,parent,isMain){
      if(request==='cos-nodejs-sdk-v5')return class FakeCos{}
      if(request==='@/lib/tencent-cos')return {
        readCosEnv:(...keys:string[])=>keys.map(k=>names[k]).find(Boolean)||'',
        putCosObjectWithAclFallback:async (_client:unknown,params:{Bucket:string;Region:string;Key:string;Body:Buffer;ContentLength:number})=>{
          if(fail)throw new Error('synthetic PUT failed')
          called=true
          assert.equal(params.Bucket,'fixture-1234567890');assert.equal(params.Region,'ap-test')
          assert.equal(params.Key,'content/fixture/one/source.webp')
          assert.equal(params.ContentLength,params.Body.length)
          await gate
        },
      }
      return original.call(this,request,parent,isMain)
    }
    storage=await import('../lib/site-media-storage')
  }finally{;(Module as unknown as {_load:typeof original})._load=original}
  const bytes=Buffer.from('fixture synthetic bytes')
  const receipts:MediaUploadObservation[]=[]
  const pending=storage.uploadSiteImage({key:'content/fixture/one/source.webp',body:bytes,contentType:'image/webp',observe:r=>receipts.push(r)})
  assert.equal(called,true);assert.equal(receipts.length,0)
  unblock();await pending
  assert.deepEqual(receipts,[{backend:'COS',bucket:'fixture-1234567890',region:'ap-test',objectKey:'content/fixture/one/source.webp',
    sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,contentType:'image/webp'}])
  fail=true
  await assert.rejects(storage.uploadSiteImage({key:'content/fixture/one/source.webp',body:bytes,observe:r=>receipts.push(r)}))
  assert.equal(receipts.length,1)
})