import assert from 'node:assert/strict'
import {test} from 'node:test'
import {withWebVideoCoverDurations} from '../lib/web-post-video-forum'
import {formatWebPostVideoDuration} from '../lib/web-post-video-references'

const asset = '12345678-1234-4123-8123-0123456789ab'
const cover = {url: '/api/media/post-video/' + asset + '/cover'}
const photo = {id: 'photo', cover: {url: '/example.jpg'}}
const first = {id: 'post-a', cover}
const unrelated = {id: 'post-b', cover}

test('looks up only present Web video covers in one batch and validates the post association', async () => {
  let calls = 0
  const rows = await withWebVideoCoverDurations([first, photo, unrelated], async (ids) => {
    calls++
    assert.deepEqual(ids, [asset])
    return [{id: asset, consumedByPostId: 'post-a', durationMs: 14_955}]
  })
  assert.equal(calls, 1)
  assert.deepEqual(rows, [{...first, cover: {...cover, durationMs: 14_955}}, photo, unrelated])
  assert.equal(formatWebPostVideoDuration(14_955), '00:15')
  assert.equal(formatWebPostVideoDuration(65_000), '01:05')
  assert.equal(formatWebPostVideoDuration(0), null)
})

test('no extra queries without a Web video; unavailable or orphaned durations do not block the feed', async () => {
  assert.deepEqual(await withWebVideoCoverDurations([photo], () => assert.fail('unexpected database lookup')), [photo])
  assert.deepEqual(await withWebVideoCoverDurations([first], async () => {throw Error('optional read unavailable')}), [first])
  assert.deepEqual(await withWebVideoCoverDurations([first], async () => [{id: asset, consumedByPostId: null, durationMs: 15_000}]), [first])
})
