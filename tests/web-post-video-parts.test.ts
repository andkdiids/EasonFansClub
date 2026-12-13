import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVideoPartPlan, getVideoPartSize, validateVideoStorageParts } from '../lib/web-post-video-parts'

const MiB = 1_048_576
const etag = '"0123456789abcdef0123456789abcdef"'
test('part plan uses the exact final length and can resume independently', () => {
  const plan = createVideoPartPlan(8 * MiB + 11, 20 * MiB)
  assert.deepEqual(plan, {declaredBytes: 8 * MiB + 11, partBytes: 8 * MiB, partCount: 2})
  assert.equal(getVideoPartSize(plan, 1), 8 * MiB)
  assert.equal(getVideoPartSize(plan, 2), 11)
  assert.throws(() => getVideoPartSize(plan, 0))
  assert.throws(() => getVideoPartSize(plan, 3))
})
test('only provider-confirmed complete parts may be committed, in order', () => {
  const plan = createVideoPartPlan(8 * MiB + 11, 20 * MiB)
  const one = {partNumber: 1, size: 8 * MiB, etag}
  const two = {partNumber: 2, size: 11, etag}
  assert.deepEqual(validateVideoStorageParts(plan, [two, one]), [{PartNumber: 1, ETag: etag}, {PartNumber: 2, ETag: etag}])
  for (const invalid of [[one], [one, one], [one, {...two, size: 12}], [one, {...two, etag: 'bad'}], [one, {...two, partNumber: 3}]]) {
    assert.throws(() => validateVideoStorageParts(plan, invalid))
  }
})
test('bad totals and unbounded part plans are rejected', () => {
  for (const total of [0, -100, 8.5, Number.NaN, 20 * MiB + 1]) assert.throws(() => createVideoPartPlan(total, 20 * MiB))
  assert.throws(() => createVideoPartPlan(1_001 * MiB, 2_000 * MiB, MiB))
})