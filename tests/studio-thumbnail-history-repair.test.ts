import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { readStudioThumbnailSource, sha256, sourceDigest } from '../lib/studio/thumbnail-core'
import { repairBlankStudioThumbnailBatch, type StudioRepairAttachment, type StudioRepairRow } from '../lib/studio/thumbnail-history-repair'
import { attachStudioHistoryDerivativeIfCurrent } from '../lib/studio/thumbnail-history-repair-store'

const cutoff = new Date('2026-01-02T00:00:00.000Z')
const date = new Date('2026-01-01T00:00:00.000Z')
const art = (hex: string, cell = 0) => ({ tool: 'beads', version: 2, pattern: { width: 2, height: 1, palette: [{ hex }], cells: [cell, -1] } })
const row = (id: string, other: Partial<StudioRepairRow> = {}): StudioRepairRow => ({
  id, userId: 'owner-a', toolSlug: 'beads', visibility: 'PUBLIC', reviewStatus: 'APPROVED', userActive: true,
  createdAt: date, updatedAt: date, thumbnailUrl: null, physicalCoverImage: '', data: art('#a10244'), ...other,
})

test('historical repair renders real WebP and preserves covers, privacy, owner scope and idempotency', async () => {
  const rows = [row('good'), row('physical', { physicalCoverImage: 'existing' }), row('whitespace', { thumbnailUrl: ' ' }),
    row('private', { visibility: 'PRIVATE' }), row('pending', { reviewStatus: 'PENDING' }),
    row('empty', { data: art('#a10244', -1) }), row('unknown', { data: null }), row('other', { userId: 'owner-b' }),
    row('bad/key'), row('too-new', { createdAt: new Date('2026-01-03') })]
  const byId = new Map(rows.map(item => [item.id, item]))
  const objects = new Map<string, Buffer>()
  const events: string[] = []
  const deps = {
    ensurePrivateDerivative: async ({ key, bytes, digest }: { key: string; bytes: Buffer; digest: string }) => {
      assert.equal(sha256(bytes), digest)
      assert.equal((await sharp(bytes).metadata()).format, 'webp')
      const pixel = await sharp(bytes).raw().toBuffer()
      assert.deepEqual([...pixel.subarray(0, 4)], [161, 2, 68, 255])
      assert.equal(pixel.at(-1), 0)
      objects.set(key, bytes); events.push('storage')
    },
    recordIntent: async (expected: StudioRepairAttachment) => {
      assert.equal('data' in expected, false); events.push('journal')
    },
    attachIfCurrent: async (expected: StudioRepairAttachment) => {
      const current = byId.get(expected.id)!
      assert.equal(current.userId, expected.userId)
      const decoded = readStudioThumbnailSource(current.data)
      assert.ok(decoded.ok); assert.equal(sourceDigest(decoded), expected.sourceHash)
      current.thumbnailUrl = expected.marker; events.push('cas'); return true
    },
  }
  const first = await repairBlankStudioThumbnailBatch(rows, cutoff, deps)
  assert.equal(first.attached, 2); assert.equal(first['has-cover'], 2); assert.equal(first['empty-original'], 1)
  assert.equal(first['missing-original'], 1); assert.equal(first['out-of-scope'], 4)
  assert.deepEqual(events, ['storage', 'journal', 'cas', 'storage', 'journal', 'cas'])
  assert.match([...objects.keys()][0], /^studio-private-thumbnails\/v1\/owner-a\/good\/[a-f0-9]{64}\.webp$/)
  assert.match([...objects.keys()][1], /^studio-private-thumbnails\/v1\/owner-b\/other\/[a-f0-9]{64}\.webp$/)
  assert.equal((await repairBlankStudioThumbnailBatch(rows, cutoff, deps)).attached, 0)
  assert.equal(events.length, 6)
})

test('repair does not attach after stale source, storage error or failed journal', async () => {
  const current = row('competing')
  const events: string[] = []
  const out = await repairBlankStudioThumbnailBatch([current, row('failed-storage'), row('failed-journal')], cutoff, {
    ensurePrivateDerivative: async ({ key }) => {
      if (key.includes('failed-storage')) throw Error('provider error')
      if (key.includes('competing')) current.data = art('#bbee22')
    },
    recordIntent: async expected => { if (expected.id === 'failed-journal') throw Error('journal error') },
    attachIfCurrent: async expected => {
      events.push(expected.id)
      const original = readStudioThumbnailSource(current.data)
      return original.ok && sourceDigest(original) === expected.sourceHash
    },
  })
  assert.deepEqual(events, ['competing'])
  assert.equal(out['source-changed'], 1); assert.equal(out['retry-storage'], 1); assert.equal(out['retry-database'], 1)
  assert.ok(current.thumbnailUrl === null)
})

test('SQL adapter verifies canonical project, exact source digest and both covers before owner-joined CAS', async () => {
  const old = row('sql')
  const original = readStudioThumbnailSource(old.data)
  assert.ok(original.ok)
  const { data: _data, ...ident } = old
  const input = { ...ident, cutoff, sourceHash: sourceDigest(original), marker: 'studio-thumb:v1:' + 'a'.repeat(64) }
  let actual: StudioRepairRow = old
  let changed = 1
  let writes = 0
  const db = { $transaction: async (work: (tx: unknown) => Promise<boolean>, options: unknown) => {
    assert.deepEqual(options, { maxWait: 1000, timeout: 3000 })
    let locked = false
    return work({
      $queryRaw: async (parts: TemplateStringsArray) => { assert.match(parts.join(' '), /FOR UPDATE/); locked = true },
      studioProject: { findUnique: async () => { assert.ok(locked); return actual } },
      $executeRaw: async (parts: TemplateStringsArray) => {
        writes++
        assert.match(parts.join(' '), /JOIN User u ON u.id = p.userId/)
        assert.match(parts.join(' '), /CAST\(p.thumbnailUrl AS BINARY\) <=>/)
        assert.match(parts.join(' '), /CAST\(p.physicalCoverImage AS BINARY\) <=>/)
        assert.match(parts.join(' '), /u.status = 'ACTIVE' AND u.isDeleted = false/)
        return changed
      },
    })
  } } as unknown as Parameters<typeof attachStudioHistoryDerivativeIfCurrent>[0]
  for (const bad of [row('SQL'), row('sql', { userId: 'other' }), row('sql', { physicalCoverImage: ' ' }),
    row('sql', { thumbnailUrl: '' }), row('sql', { data: art('#a1bb44') }), row('sql', { updatedAt: cutoff })]) {
    actual = bad
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, input), false)
  }
  assert.equal(writes, 0)
  actual = old
  assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, input), true)
  changed = 0
  assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, input), false)
  assert.equal(writes, 2)
})
