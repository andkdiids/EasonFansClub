import assert from 'node:assert/strict'
import { test } from 'node:test'
import COS from 'cos-nodejs-sdk-v5'
import { buildVideoPartPermit } from '../lib/web-post-video-part-permit'
import { createVideoPartPlan } from '../lib/web-post-video-parts'

const cos = new COS({SecretId: 'fixturekey', SecretKey: 'local-fixture-not-a-credential'})
const location = {bucket: 'fixture-12345678', region: 'ap-guangzhou'}
const reservation = {
  state: 'UPLOADING' as const, objectKey: 'web-post-video/raw/3ca6cb31-402b-45fb-a374-8d465dad874a',
  uploadId: 'fixture123', expiresAtMs: 1_099_000, plan: createVideoPartPlan(8_388_619, 20_000_000),
}
const now = 1_000_000
const sign: Parameters<typeof buildVideoPartPermit>[4] = (config) =>
  new Promise((resolve, reject) => cos.getObjectUrl(config, (error, data) => error ? reject(error) : resolve(data.Url)))

test('actual SDK signs only the reserved part and exact length over HTTPS', async () => {
  const permit = await buildVideoPartPermit(location, reservation, 2, now, sign)
  assert.equal(permit.method, 'PUT')
  assert.equal(permit.bytes, 11)
  assert.equal(permit.expiresAtMs, reservation.expiresAtMs)
  const query = new URL(permit.url).searchParams
  assert.ok(query.get('q-header-list')?.includes('content-length'))
  assert.equal(query.get('partNumber'), '2')
  assert.equal(query.get('uploadId'), reservation.uploadId)
})

test('expired or foreign-prefix reservations do not issue a storage signature', async () => {
  const unexpected = async () => assert.fail('sign must not be called')
  await assert.rejects(buildVideoPartPermit(location, {...reservation, expiresAtMs: now + 1}, 1, now, unexpected))
  await assert.rejects(buildVideoPartPermit(location, {...reservation, objectKey: 'another/project'}, 1, now, unexpected))
  await assert.rejects(buildVideoPartPermit(location, reservation, 3, now, unexpected))
})