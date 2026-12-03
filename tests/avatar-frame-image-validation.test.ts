import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { validateAvatarFramePng, AvatarFrameImageError } from '../lib/avatar-frame-image-validation'

test('shared V1 PNG validator decodes real alpha pixels and leaves original bytes unchanged',async()=>{
 const bytes=await sharp({create:{width:128,height:128,channels:4,background:{r:43,g:67,b:91,alpha:0.25}}}).png().toBuffer()
 const original=Buffer.from(bytes)
 assert.deepEqual(await validateAvatarFramePng(bytes),{width:128,height:128,hasAlpha:true})
 assert.deepEqual(bytes,original)
 const pixel=await sharp(bytes).raw().toBuffer();assert.ok(Math.abs(pixel[3]-64)<=1)
})
test('shared validator rejects disguised formats, missing alpha, wrong geometry and corrupt pixels',async()=>{
 const fixture=(width:number,height:number,channels:3|4)=>sharp({create:{width,height,channels,background:{r:10,g:20,b:30,alpha:0.5}}})
 const cases=[await fixture(128,128,4).jpeg().toBuffer(),await fixture(128,128,3).png().toBuffer(),await fixture(128,129,4).png().toBuffer(),await fixture(127,127,4).png().toBuffer(),await fixture(2049,2049,4).png().toBuffer()]
 for(const bytes of cases)await assert.rejects(validateAvatarFramePng(bytes),AvatarFrameImageError)
 const png=await fixture(128,128,4).png().toBuffer()
 await assert.rejects(validateAvatarFramePng(png.subarray(0,40)),AvatarFrameImageError)
 await assert.rejects(validateAvatarFramePng(Buffer.alloc(2097153)),(e:unknown)=>e instanceof AvatarFrameImageError&&e.status===413)
})
