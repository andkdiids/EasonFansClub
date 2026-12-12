import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { createStudioAdminThumbnailRepairHandler } from '../lib/studio/thumbnail-history-admin-handler'
import { createVerifiedStudioRepairStorage } from '../lib/studio/thumbnail-history-repair-cos'
import { attachStudioHistoryDerivativeIfCurrent } from '../lib/studio/thumbnail-history-repair-store'
import { readStudioThumbnailSource, sourceDigest } from '../lib/studio/thumbnail-core'
import type { StudioRepairRow } from '../lib/studio/thumbnail-history-repair'

const id = 'studio-one'
const actorId = 'operator-one'
const owner = 'owner-one'
const date = new Date('2026-01-01')
const now = new Date('2026-01-02')
const row: StudioRepairRow = {
  id, userId: owner, createdAt: date, updatedAt: date, visibility: 'PUBLIC', reviewStatus: 'APPROVED',
  toolSlug: 'beads', userActive: true, thumbnailUrl: null, physicalCoverImage: '',
  data: { tool: 'beads', version: 2, pattern: { width: 1, height: 1, palette: [{ hex: '#aabbcc' }], cells: [0] } },
}
const req = (role?: string, origin = 'https://local.invalid') => new Request('https://local.invalid/admin/repair/' + id, {
  method: 'POST', headers: { Origin: origin, ...(role ? { 'X-Isolated-Role': role } : {}) },
})

test('one-project HTTP handler enforces origin, authentication, exact SUPER_ADMIN and off-by-default', async () => {
  let reads = 0, renders = 0, commits = 0, enabled = false
  const handle = createStudioAdminThumbnailRepairHandler({
    enabled: () => enabled,
    rejectOrigin: request => request.headers.get('Origin') === 'https://local.invalid' ? null : new Response(null, { status: 403 }),
    requireAdmin: async request => {
      const role = request.headers.get('X-Isolated-Role')
      return role ? { user: { id: actorId, role }, response: null } : { user: null, response: new Response(null, { status: 401 }) }
    },
    readEligible: async projectId => { reads++; return projectId === id ? row : null },
    storageFor: () => ({ ensurePrivateDerivative: async ({ key }) => {
      assert.match(key, /^studio-private-thumbnails\/v1\/owner-one\/studio-one\//); renders++
    } }),
    auditedAttach: async (expected, actor) => { assert.equal(expected.id, id); assert.equal(actor, actorId); commits++; return true },
    now: () => now,
  })
  assert.equal((await handle(req('SUPER_ADMIN'), id)).status, 404)
  enabled = true
  assert.equal((await handle(req('SUPER_ADMIN', 'https://other.invalid'), id)).status, 403)
  assert.equal((await handle(req(), id)).status, 401)
  assert.equal((await handle(req('ADMIN'), id)).status, 403)
  assert.equal((await handle(req('SUPER_ADMIN'), 'wrong/path')).status, 404)
  assert.deepEqual([reads, renders, commits], [0, 0, 0])
  const result = await handle(req('SUPER_ADMIN'), id)
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await result.json(), { result: 'attached' })
  assert.deepEqual([reads, renders, commits], [1, 1, 1])
})

test('verified derivative refuses versioned/unknown, never blindly overwrites and verifies duplicate bytes', async () => {
  const bytes = Buffer.from('synthetic bounded content'), digest = createHash('sha256').update(bytes).digest('hex')
  const key = 'studio-private-thumbnails/v1/' + owner + '/' + id + '/' + digest + '.webp'
  let writes = 0, versionVerified = false, same = false
  const provider = createVerifiedStudioRepairStorage({
    checkNeverVersioned: async () => versionVerified,
    putPrivateIfAbsent: async () => { writes++; return 'exists' },
    readExistingPrivate: async (_key, limit) => { assert.equal(limit, bytes.length); return same ? bytes : Buffer.alloc(limit) },
  })
  await assert.rejects(provider.ensurePrivateDerivative({ key, bytes, digest }), /not verified/)
  assert.equal(writes, 0)
  versionVerified = true
  await assert.rejects(provider.ensurePrivateDerivative({ key, bytes, digest }), /mismatch/)
  same = true
  await provider.ensurePrivateDerivative({ key, bytes, digest })
  await assert.rejects(provider.ensurePrivateDerivative({ key: '../bad', bytes, digest }), /Invalid/)
  assert.equal(writes, 2)
})

test('audited CAS rechecks operator and rolls back marker if writing the journal fails', async () => {
  let validActor = true, failJournal = true, committed = false, journalCount = 0
  const src = readStudioThumbnailSource(row.data)
  assert.ok(src.ok)
  const db = { $transaction: async (work: (tx: unknown) => Promise<boolean>) => {
    let pending = false
    const result = await work({
      $queryRaw: async (parts: TemplateStringsArray) => parts.join(' ').includes("role = 'SUPER_ADMIN'") ? (validActor ? [{ id: actorId }] : []) : [{ id }],
      studioProject: { findUnique: async () => row },
      $executeRaw: async () => { pending = true; return 1 },
      userOperationLog: { create: async ({ data }: { data: Record<string, unknown> }) => {
        assert.ok(pending); assert.equal(data.operatorUserId, actorId); assert.equal(data.userId, owner)
        assert.equal(data.targetId, id); assert.ok(!JSON.stringify(data).includes('studio-private-thumbnails/'))
        if (failJournal) throw Error('fixture audit failure')
        journalCount++
      } },
    })
    if (result) committed = pending
    return result
  } } as unknown as Parameters<typeof attachStudioHistoryDerivativeIfCurrent>[0]
  const expected = { ...row, cutoff: now, sourceHash: sourceDigest(src), marker: 'studio-thumb:v1:' + 'a'.repeat(64) }
  validActor = false
  assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, expected, actorId), false)
  validActor = true
  await assert.rejects(attachStudioHistoryDerivativeIfCurrent(db, expected, actorId), /audit failure/)
  assert.equal(committed, false)
  failJournal = false
  assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, expected, actorId), true)
  assert.equal(committed, true); assert.equal(journalCount, 1)
})
