import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readAppleStillIdentifier, readAppleVideoIdentifier } from '../lib/apple-live-photo'
import { classifySelection, probeLivePhotoUpload } from '../lib/live-photo-probe'

import { first, second, reader, jpeg, heic, movie, u16, bytes, tiff } from './fixtures/apple-live-photo-media'
import { detectSelectedMedia } from '../lib/live-photo-browser'

test('Apple JPEG EXIF and QuickTime metadata pair by the actual content identifier', () => {
  const still = jpeg(first)
  for (const fullMeta of [false, true]) {
    const video = movie(first, fullMeta)
    assert.equal(readAppleStillIdentifier(still.length, reader(still)), first)
    assert.equal(readAppleVideoIdentifier(video.length, reader(video)), first)
    const result = classifySelection([{ head: still, size: still.length }, { head: video, size: video.length }])
    assert.equal(result[0].pairing, 'APPLE')
    assert.equal(result[0].pairedVideoIndex, 1)
    const probe = probeLivePhotoUpload({ cover: still, video, maxDurationSeconds: 5, maxUploadBytes: 30 * 1024 * 1024 })
    assert.equal(probe.ok, true)
    assert.equal(probe.pairing, 'APPLE')
  }
})

test('HEIC metadata can be read after a large image without loading image bytes', () => {
  const still = heic(first)
  let largestRead = 0
  let totalRead = 0
  const get = (offset: number, length: number) => {
    assert.ok(offset >= 0 && offset + length <= still.length)
    largestRead = Math.max(largestRead, length)
    totalRead += length
    return still.subarray(offset, offset + length)
  }
  assert.equal(readAppleStillIdentifier(still.length, get), first)
  assert.ok(largestRead < 1024 * 1024)
  assert.ok(totalRead < 1024 * 1024)
  const video = movie(first, false)
  const result = classifySelection([
    { head: still, size: still.length },
    { head: video, size: video.length },
  ])
  assert.equal(result[0].pairing, 'APPLE')
  assert.equal(result[0].pairedVideoIndex, 1)
})

test('missing, mismatched, forged and truncated metadata never invent a pair', () => {
  const still = jpeg(first)
  const other = movie(second, false)
  const missing = classifySelection([{ head: still, size: still.length }])
  assert.equal(missing[0].notifyMissingVideo, true)
  const mismatch = classifySelection([{ head: still, size: still.length }, { head: other, size: other.length }])
  assert.equal(mismatch[0].notifyMissingVideo, true)
  assert.equal(mismatch[0].pairedVideoIndex, undefined)
  const forged = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe2]), u16(80), Buffer.alloc(78), bytes('Apple iOS\0'), tiff(first), Buffer.from([0xff, 0xd9])])
  assert.equal(readAppleStillIdentifier(forged.length, reader(forged)), undefined)
  for (const truncated of [still.subarray(0, 20), movie(first, false).subarray(0, 32), heic(first).subarray(0, 200)]) {
    assert.equal(readAppleStillIdentifier(truncated.length, reader(truncated)), undefined)
    assert.equal(readAppleVideoIdentifier(truncated.length, reader(truncated)), undefined)
  }
})

test('raw browser files use bounded structured reads for deep HEIC EXIF and exact MOV pairing', async()=>{
  const still=heic(first), video=movie(first,false)
  class MeasuredFile extends File{
    read=0
    override slice(start?:number,end?:number,contentType?:string):Blob{
      const result=super.slice(start,end,contentType)
      this.read+=result.size
      return result
    }
  }
  const a=new MeasuredFile([new Uint8Array(still)],'fixture.heic',{type:'image/heic'})
  const b=new File([new Uint8Array(video)],'other-name.mov',{type:'video/quicktime'})
  const result=await detectSelectedMedia([a,b])
  assert.equal(result.items[0].kind,'live-photo')
  assert.equal(result.items[0].pairing,'APPLE')
  assert.equal(result.items[0].pairedVideo,b)
  assert.ok(a.read<1024*1024,'do not read the 5 MB image data for a metadata identifier')
})

test('an impossible Motion Photo offset stays an incomplete candidate, not a silent ordinary upload',()=>{
  const xmp=Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GCamera:MicroVideo="1" GCamera:MicroVideoOffset="990000"/>')
  const raw=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe1,0,xmp.length+2]),xmp,Buffer.from([0xff,0xd9])])
  const [item]=classifySelection([{head:raw,size:raw.length}])
  assert.equal(item.notifyMissingVideo,true)
  assert.equal(item.pairedVideoIndex,undefined)
  const app2=Buffer.from(raw)
  app2[3]=0xe2 // Looks like XMP text, but is not a real JPEG APP1 XMP packet.
  const [forged]=classifySelection([{head:app2,size:app2.length}])
  assert.equal(forged.notifyMissingVideo,false)
  assert.equal(forged.kind,'image')
})

test('a selected substitute is validated by bytes and never labeled an Apple original',()=>{
  const cover=jpeg(first),video=movie(second,false)
  const base={cover,video,maxDurationSeconds:5,maxUploadBytes:30*1024*1024,manualPairing:true}
  assert.equal(probeLivePhotoUpload(base).ok,true)
  assert.equal(probeLivePhotoUpload(base).pairing,'MANUAL')
  assert.equal(probeLivePhotoUpload({...base,video:movie(first,false)}).pairing,'APPLE')
  assert.equal(probeLivePhotoUpload({...base,video:Buffer.from('not a video')}).ok,false)
})

test('complete Android XMP motion submits original bytes while a confirmed replacement overrides an embedded clip',async()=>{
  const clip=movie(first,false)
  clip.write('isom',8,4,'ascii')
  clip.write('isom',16,4,'ascii')
  const xmp=Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GCamera:MicroVideo="1" GCamera:MicroVideoOffset="'+clip.length+'"/>')
  const cover=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe1,0,xmp.length+2]),xmp,Buffer.from([0xff,0xd9]),clip])
  const file=new File([new Uint8Array(cover)],'fixture-motion.jpg',{type:'image/jpeg'})
  const found=await detectSelectedMedia([file])
  assert.equal(found.items[0].kind,'live-photo')
  assert.equal(found.items[0].pairing,'MOTION_PHOTO')
  assert.equal(found.items[0].file,file)
  assert.equal(found.items[0].notifyMissingVideo,false)
  const base={cover,maxDurationSeconds:5,maxUploadBytes:30*1024*1024}
  const original=probeLivePhotoUpload(base)
  assert.equal(original.ok,true)
  assert.equal(original.pairing,'MOTION_PHOTO')
  assert.deepEqual(Buffer.from(original.embeddedVideo!),clip)
  const replacement=probeLivePhotoUpload({...base,video:movie(second,false),manualPairing:true})
  assert.equal(replacement.ok,true)
  assert.equal(replacement.pairing,'MANUAL')
  assert.equal(replacement.embeddedVideo,undefined)
})
