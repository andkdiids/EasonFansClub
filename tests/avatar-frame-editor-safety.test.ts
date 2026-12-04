import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { optimizeFramePng } from '../lib/studio/frame-png-optimization'
import { readBoundedFrameBody,readFrameJson } from '../lib/studio/frame-request'
test('PNG optimization preserves exact RGBA samples including translucent edges',async()=>{
 const width=256,raw=Buffer.alloc(width*width*4);for(let i=0;i<raw.length;i+=4){raw[i]=(i/4)%256;raw[i+1]=37;raw[i+2]=211;raw[i+3]=(i/4)%255}
 const original=await sharp(raw,{raw:{width,height:width,channels:4}}).png({compressionLevel:0}).toBuffer()
 const optimized=await optimizeFramePng(original)
 assert.ok(optimized.length<original.length)
 assert.deepEqual(await sharp(optimized).ensureAlpha().raw().toBuffer(),raw)
 await assert.rejects(optimizeFramePng(Buffer.from('not png')),/真实PNG/)
 const opaque=await sharp({create:{width,height:width,channels:3,background:'blue'}}).png().toBuffer()
 await assert.rejects(optimizeFramePng(opaque),/透明画布/)
})
test('bounded request reading rejects oversized chunks without trusting Content-Length',async()=>{
 let cancelled=false
 const stream=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new Uint8Array(16));controller.enqueue(new Uint8Array(16))},cancel(){cancelled=true}})
 const request=new Request('http://localhost/upload',{method:'POST',body:stream,duplex:'half'} as RequestInit)
 await assert.rejects(readBoundedFrameBody(request,20),/BODY_TOO_LARGE/);assert.equal(cancelled,true)
 assert.deepEqual(await readFrameJson(new Request('http://localhost/json',{method:'POST',body:'{"ok":true}'})),{ok:true})
 await assert.rejects(readFrameJson(new Request('http://localhost/json',{method:'POST',body:'{oops'})),/INVALID_JSON/)
})

test('COS cleanup treats only confirmed absence as a successful deletion',async()=>{
 const {isMissingFrameCosObject}=await import('../lib/studio/frame-maintenance')
 for(const missing of [{statusCode:404},{code:'NoSuchKey'},{error:{Code:'NoSuchKey'}}])assert.equal(isMissingFrameCosObject(missing),true)
 for(const failure of [{statusCode:403},{statusCode:500},{code:'AccessDenied'},new Error('connection reset'),null])assert.equal(isMissingFrameCosObject(failure),false)
})

test('perceptual hashes compare transparent compositions as advisory data only',async()=>{
 const {framePerceptualHash,frameHashDistance}=await import('../lib/studio/frame-similarity')
 const a=await sharp({create:{width:256,height:256,channels:4,background:{r:30,g:80,b:120,alpha:.6}}}).png().toBuffer()
 const b=await sharp(a).png({compressionLevel:0}).toBuffer()
 const ha=await framePerceptualHash(a),hb=await framePerceptualHash(b)
 assert.match(ha,/^[a-f0-9]{16}$/);assert.equal(ha,hb);assert.equal(frameHashDistance(ha,hb),0)
 assert.equal(frameHashDistance('0000000000000000','ffffffffffffffff'),64)
 assert.equal(frameHashDistance('untrusted','ffffffffffffffff'),65)
})
