import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { privateThumbnailSource, readStudioThumbnailSource, renderStudioThumbnail, sha256, sourceDigest, thumbnailMarker, thumbnailObjectKey } from '../lib/studio/thumbnail-core'
import { readGuardedStudioThumbnail, writePrivateStudioThumbnail, type ThumbnailRow, type ThumbnailSnapshot } from '../lib/studio/thumbnail-service'

const data = { version: 1, tool: 'beads', pattern: { width: 3, height: 2, palette: [{ hex: '#f00' }, { hex: '#123456' }], cells: [0, -1, 1, 1, 0, -1] } }
const source = readStudioThumbnailSource(data)
if (!source.ok) throw Error('malformed fixture')

async function fixture(overrides: Partial<ThumbnailRow> = {}) {
  const preview = await renderStudioThumbnail(source as Extract<typeof source, { ok: true }>)
  const row: ThumbnailRow = { id: 'work-a', userId: 'owner-a', toolSlug: 'beads', userActive: true, thumbnailUrl: thumbnailMarker(preview.digest),
    updatedAt: new Date('2026-12-01T00:00:00Z'), visibility: 'PUBLIC', reviewStatus: 'APPROVED', ...overrides }
  const select = { viewerId: 'reader', projectId: row.id, digest: preview.digest }
  return { row, preview, select }
}

test('sharp nearest-neighbor encodes actual asymmetric pixels losslessly and deterministically', async () => {
  const { bytes, digest } = await renderStudioThumbnail(source)
  const baseline = JSON.stringify(data)
  const { data: rgba, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, 480)
  assert.equal(info.height, 320)
  const px = (x: number, y: number) => Array.from(rgba.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4))
  assert.deepEqual(px(159, 159), [255, 0, 0, 255])
  assert.equal(px(160, 159)[3], 0)
  assert.deepEqual(px(320, 159), [18, 52, 86, 255])
  assert.deepEqual(px(1, 160), [18, 52, 86, 255])
  assert.equal(digest, sha256((await renderStudioThumbnail(source)).bytes))
  assert.equal(baseline, JSON.stringify(data))
  assert.deepEqual(readStudioThumbnailSource(null), { ok: false, reason: 'missing-original' })
  assert.deepEqual(readStudioThumbnailSource({ ...data, pattern: { ...data.pattern, palette: [{ hex: 'NO' }, { hex: '#234' }] } }), { ok: false, reason: 'invalid-color' })
})

test('one strict generated namespace and one same-origin URL; malformed stored input is not reused', async () => {
  const f = await fixture()
  assert.match(thumbnailObjectKey(f.row.userId, f.row.id, f.preview.digest)!, /^studio-private-thumbnails\/v1\/owner-a\/work-a\/[a-f\d]{64}\.webp$/)
  assert.match(privateThumbnailSource(f.row.id, f.row.thumbnailUrl)!, /^\/api\/studio\/projects\/work-a\/thumbnail\?v=[a-f\d]{64}$/)
  assert.equal(thumbnailObjectKey('owner/a', f.row.id, f.preview.digest), null)
  assert.equal(thumbnailObjectKey('owner-a', f.row.id, 'https://example.com/foo'), null)
  assert.equal(privateThumbnailSource(f.row.id, 'studio-thumb:v1:some/other/key'), null)
})

test('protected owner/moderation; other members cannot cause private, pending, rejected, unlisted or inactive storage reads', async () => {
  for (const state of [{ visibility: 'PRIVATE' }, { reviewStatus: 'PENDING' }, { reviewStatus: 'REJECTED' }, { visibility: 'UNLISTED' }, { userActive: false }] satisfies Array<Partial<ThumbnailRow>>) {
    const f = await fixture(state)
    let reads = 0
    const deps = { readAuthority: async () => ({ row: f.row, canModerate: false }), readPrivateBytes: async () => { reads++; return f.preview.bytes } }
    assert.deepEqual(await readGuardedStudioThumbnail(f.select, deps), { status: 404 })
    assert.equal(reads, 0)
    assert.equal((await readGuardedStudioThumbnail({ ...f.select, viewerId: f.row.userId }, deps)).status, f.row.userActive ? 200 : 404)
    assert.equal((await readGuardedStudioThumbnail(f.select, { ...deps, readAuthority: async () => ({ row: f.row, canModerate: true }) })).status, 200)
  }
})

test('public success, revoked during read, stale/changed version, corrupted content and failed provider', async () => {
  const f = await fixture()
  const deps = { readAuthority: async () => ({ row: f.row, canModerate: false }), readPrivateBytes: async () => f.preview.bytes }
  assert.equal((await readGuardedStudioThumbnail(f.select, deps)).status, 200)
  let ticket = 0
  const revocation = await readGuardedStudioThumbnail(f.select, {
    ...deps, readAuthority: async () => ({ row: ++ticket === 1 ? f.row : { ...f.row, visibility: 'PRIVATE' }, canModerate: false }),
  })
  assert.deepEqual(revocation, { status: 404 })
  ticket = 0
  assert.deepEqual(await readGuardedStudioThumbnail(f.select, {
    ...deps, readAuthority: async () => ({ row: ++ticket === 1 ? f.row : { ...f.row, thumbnailUrl: thumbnailMarker('b'.repeat(64)) }, canModerate: false }),
  }), { status: 404 })
  assert.deepEqual(await readGuardedStudioThumbnail({ ...f.select, digest: 'c'.repeat(64) }, deps), { status: 404 })
  assert.deepEqual(await readGuardedStudioThumbnail(f.select, { ...deps, readPrivateBytes: async () => Buffer.from('wrong') }), { status: 503 })
  assert.deepEqual(await readGuardedStudioThumbnail(f.select, { ...deps, readPrivateBytes: async () => { throw Error('timeout') } }), { status: 503 })
})

test('private storage before attach, CAS loss never reported as success, stable object is not uploaded twice', async () => {
  const f = await fixture({ visibility: 'PRIVATE', reviewStatus: 'PENDING' })
  let row: ThumbnailSnapshot = { ...f.row, thumbnailUrl: null, data }
  let attach = 0
  const objects = new Map<string, Buffer>()
  const events: string[] = []
  const deps = {
    checkScopedHead: async (key: string) => objects.has(key),
    putPrivateBytes: async (key: string, bytes: Buffer) => { events.push('private'); assert.ok(key.startsWith('studio-private-thumbnails/')); objects.set(key, bytes) },
    currentSourceCas: async (expected: ThumbnailRow, digest: string, marker: string) => {
      events.push('cas')
      if (row.updatedAt.getTime() !== expected.updatedAt.getTime() || row.thumbnailUrl !== expected.thumbnailUrl) return false
      assert.equal(digest, sourceDigest(source))
      row = { ...row, thumbnailUrl: marker }
      attach++
      return true
    },
  }
  const before = row
  assert.equal((await writePrivateStudioThumbnail(before, deps)).reason, 'stored')
  assert.deepEqual(events, ['private', 'cas'])
  events.length = 0
  assert.equal((await writePrivateStudioThumbnail(row, deps)).reason, 'unchanged')
  assert.deepEqual(events, ['cas'])
  assert.equal(row.updatedAt, before.updatedAt)
  assert.equal(row.data, before.data)
  const conflict = await writePrivateStudioThumbnail(before, { ...deps, currentSourceCas: async () => false })
  assert.deepEqual(conflict, { saved: false, reason: 'source-changed' })
  assert.equal(attach, 2)
})
