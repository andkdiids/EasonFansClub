import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { decideDynamicUpload, originalDynamicImageObject } from '../lib/dynamic-image-upload-policy'
test('real decoder identifies two frames with delay and transparency; exact original survives upload', async () => {
  // A complete GIF89a with global black/white palette, loop extension, two frames.
  const gif = Buffer.from(
    '47494638396101000100800000000000ffffff' +
    '21ff0b4e45545343415045322e300301020000' +
    '21f90401070000002c0000000001000100000202440100' +
    '21f904010d0000002c00000000010001000002024c0100' +
    '3b', 'hex')
  const decoded = sharp(gif,{animated:true,failOn:'error'})
  const metadata=await decoded.metadata()
  assert.equal(metadata.format,'gif')
  assert.equal(metadata.pages,2)
  assert.deepEqual(metadata.delay,[70,130])
  assert.equal(metadata.hasAlpha,true)
  const raw=await decoded.ensureAlpha().raw().toBuffer()
  assert.equal(raw.length,8)
  const actual={format:metadata.format,animated:(metadata.pages??1)>1}
  const admin={id:'a',role:'ADMIN'}
  const user={id:'u',role:'USER'}
  const original=originalDynamicImageObject('profile/a/verified-fixture',gif,decideDynamicUpload(admin,'avatar',actual))
  assert.equal(original.body.equals(gif),true)
  assert.deepEqual(decideDynamicUpload(user,'avatar',actual),{action:'deny',code:'DYNAMIC_UPLOAD_FORBIDDEN'})
})
