import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_DYNAMIC_IMAGE_POLICY, DYNAMIC_IMAGE_MODULES, decideDynamicUpload, mayUploadDynamicImage, originalDynamicImageObject } from '../lib/dynamic-image-upload-policy'
const admin = { id:'a', role:'ADMIN' }
const user = { id:'u', role:'USER', groupIds:['g'] }
test('all registered modules default admin-only', () => {
  for (const targetModule of DYNAMIC_IMAGE_MODULES) {
    assert.equal(mayUploadDynamicImage(admin,targetModule),true)
    assert.equal(mayUploadDynamicImage({id:'s',role:'SUPER_ADMIN'},targetModule),true)
    assert.equal(mayUploadDynamicImage(user,targetModule),false)
    assert.equal(mayUploadDynamicImage(null,targetModule),false)
  }
})
test('global disabled or no explicit ordinary grant denies',()=>{
  assert.equal(mayUploadDynamicImage(admin,'avatar',{...DEFAULT_DYNAMIC_IMAGE_POLICY,enabled:false}),false)
  assert.equal(mayUploadDynamicImage(user,'avatar',{...DEFAULT_DYNAMIC_IMAGE_POLICY,ordinaryUploadsEnabled:true}),false)
})
test('identity/group/role grants cannot cross modules',()=>{
  const policy={...DEFAULT_DYNAMIC_IMAGE_POLICY,ordinaryUploadsEnabled:true,grants:[{module:'avatar' as const,userIds:['u']},{module:'comment' as const,groupIds:['g']},{module:'post' as const,roles:['CREATOR']}]}
  assert.equal(mayUploadDynamicImage(user,'avatar',policy),true)
  assert.equal(mayUploadDynamicImage(user,'comment',policy),true)
  assert.equal(mayUploadDynamicImage(user,'post',policy),false)
  assert.equal(mayUploadDynamicImage({id:'other',role:'USER'},'avatar',policy),false)
  assert.equal(mayUploadDynamicImage({id:'other',role:'CREATOR'},'post',policy),true)
})
test('GIF regardless of frame count fails closed for ordinary actors; static unchanged',()=>{
  for(const animated of [false,true]) assert.deepEqual(decideDynamicUpload(user,'post',{format:'gif',animated}),{action:'deny',code:'DYNAMIC_UPLOAD_FORBIDDEN'})
  for(const format of ['jpeg','png','webp']) assert.deepEqual(decideDynamicUpload(user,'post',{format,animated:false}),{action:'legacy-static'})
  assert.deepEqual(decideDynamicUpload(admin,'avatar',{format:'png',animated:true}),{action:'deny',code:'DYNAMIC_FORMAT_UNSUPPORTED'})
  assert.deepEqual(decideDynamicUpload(user,'avatar',{format:'webp',animated:true}),{action:'deny',code:'DYNAMIC_UPLOAD_FORBIDDEN'})
})
test('GIF original passthrough byte identity and safe resource key',()=>{
  const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64')
  const snapshot=Buffer.from(bytes)
  const decision=decideDynamicUpload(admin,'avatar',{format:'gif',animated:true})
  const payload=originalDynamicImageObject('profile/actor/immutable-resource',bytes,decision)
  assert.equal(payload.contentType,'image/gif')
  assert.equal(payload.key,'profile/actor/immutable-resource/motion-original.gif')
  assert.deepEqual(payload.body,snapshot)
  assert.equal(payload.body,bytes)
  assert.throws(()=>originalDynamicImageObject('../bad',bytes,decision))
  assert.throws(()=>originalDynamicImageObject('profile/test',Buffer.alloc(20),decision))
  assert.throws(()=>originalDynamicImageObject('profile/test',bytes,decideDynamicUpload(user,'avatar',{format:'gif',animated:true})))
})
