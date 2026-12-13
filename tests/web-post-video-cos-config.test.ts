import assert from 'node:assert/strict'
import test from 'node:test'
import {resolveWebVideoCosConfig} from '../lib/web-post-video-cos-config'

const site = {TENCENT_COS_BUCKET: 'example-123', TENCENT_COS_REGION: 'ap-guangzhou',
  TENCENT_COS_SECRET_ID: 'test-id', TENCENT_COS_SECRET_KEY: 'test-secret', TENCENT_COS_SESSION_TOKEN: 'test-session'}

test('reuse the existing site storage settings only when no dedicated settings were supplied', () => {
  assert.deepEqual(resolveWebVideoCosConfig(site), {
    bucket: 'example-123', region: 'ap-guangzhou', secretId: 'test-id', secretKey: 'test-secret', token: 'test-session',
  })
  assert.equal(resolveWebVideoCosConfig({...site, WEB_POST_VIDEO_COS_BUCKET: 'different-123'}), null)
  assert.equal(resolveWebVideoCosConfig({}), null)
  assert.equal(resolveWebVideoCosConfig(site, false), null)
})

test('dedicated settings override all site settings without inheriting site tokens', () => {
  assert.deepEqual(resolveWebVideoCosConfig({...site, WEB_POST_VIDEO_COS_BUCKET: 'different-123',
    WEB_POST_VIDEO_COS_REGION: 'ap-shanghai', WEB_POST_VIDEO_COS_SECRET_ID: 'different-id',
    WEB_POST_VIDEO_COS_SECRET_KEY: 'different-secret'}), {
    bucket: 'different-123', region: 'ap-shanghai', secretId: 'different-id', secretKey: 'different-secret',
  })
})
