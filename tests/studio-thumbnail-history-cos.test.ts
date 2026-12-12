import assert from 'node:assert/strict'
import test from 'node:test'
import { createStudioCosLegacyObjectReader } from '../lib/studio/thumbnail-history-cos'

const key = 'studio/projects/owner/project/0123456789abcdef01234567.webp'
const bucket = 'fixture-123'
const valid = { Name: bucket, Prefix: key, IsTruncated: 'false' as const, Contents: [], CommonPrefixes: [] }
type Response = Awaited<ReturnType<Parameters<typeof createStudioCosLegacyObjectReader>[2]>>
const objectAt = (Key: string) => ({ Key } as Response['Contents'][number])

test('Studio COS audit signs only an exact scoped one-entry listing', async () => {
  let calls = 0
  const read = createStudioCosLegacyObjectReader(bucket, 'region', async request => {
    ++calls
    assert.deepEqual(request, { Bucket: bucket, Region: 'region', Prefix: key, MaxKeys: 1 })
    return valid
  })
  assert.equal(await read('../../file'), 'unknown')
  assert.equal(await read('https://example.test/' + key), 'unknown')
  assert.equal(calls, 0)
  assert.equal(await read(key), 'missing')
  assert.equal(calls, 1)
})

test('Studio COS audit confirms present and preserves ambiguous or failed responses', async () => {
  const read = (data: Response) => createStudioCosLegacyObjectReader(bucket, 'region', async () => data)(key)
  assert.equal(await read({ ...valid, Contents: [objectAt(key)] }), 'present')
  for (const data of [
    { ...valid, Name: 'wrong' }, { ...valid, Prefix: '' },
    { ...valid, IsTruncated: 'true' as const },
    { ...valid, Contents: [objectAt(key + '.other')] },
    { ...valid, CommonPrefixes: [{ Prefix: key }] },
  ]) assert.equal(await read(data), 'unknown')
  for (const statusCode of [403, 404, 429, 500]) {
    assert.equal(await createStudioCosLegacyObjectReader(bucket, 'region', async () => { throw { statusCode } })(key), 'unknown')
  }
})
