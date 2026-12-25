import assert from 'node:assert/strict'
import Module from 'node:module'
import test from 'node:test'

test('approved source replacement atomically advances editable source, review and worn render', async () => {
  const time = new Date('2026-12-01T00:00:00.000Z')
  const layer = (id: string, assetId: string, kind: 'BODY' | 'DECORATION') =>
    ({ id, assetId, kind, name: id, x: 512, y: 512, scale: 1, rotation: 0, opacity: 1, visible: true, locked: false })
  const document = { tool: 'avatar-frame', version: 1, mode: 'FREE_PNG', ringThickness: 80, cropEnabled: false,
    layers: [layer('body', 'old-body', 'BODY'), layer('petal', 'shared-petal', 'DECORATION')] }
  const immutable = { id: 'approval', version: 1, status: 'APPROVED', document, name: 'Frame',
    description: '', copyrightDeclaration: 'Creator original', finalAssetId: 'old-final' }
  const initial = { project: { id: 'project', userId: 'creator', toolSlug: 'avatar-frame', version: 1, reviewStatus: 'APPROVED', data: document },
    frame: { updatedAt: time, imageUrl: 'https://old.invalid/png', storageKey: 'old-public' }, active: immutable,
    activeSubmissionId: immutable.id, references: [] as Array<{ assetId: string }>, audit: [] as object[] }
  let current = structuredClone(initial), staged = 0, failLog = false, staleAtPublish = false, ambiguousAfterCommit = false
  const removed: string[] = [], uploaded: string[] = []
  const snapshot = () => ({ id: 'product', projectId: 'project', creatorId: 'creator', activeSubmissionId: current.activeSubmissionId,
    ActiveSubmission: current.active, Project: current.project, AvatarFrame: current.frame })
  const db = {
    frameMarketProduct: { findUnique: async () => structuredClone(snapshot()) },
    $transaction: async (work: (tx: object) => Promise<unknown>) => {
      const before = structuredClone(current)
      let result: unknown
      try { result = await work({
        $queryRaw: async () => [],
        frameMarketProduct: { findUniqueOrThrow: async () => snapshot(), update: async ({ data }: { data: { activeSubmissionId: string } }) => { current.activeSubmissionId = data.activeSubmissionId } },
        frameMarketAsset: { findMany: async () => [{ id: 'new-body', purpose: 'ORIGINAL', bytes: 1 }, { id: 'new-final', purpose: 'FINAL', bytes: 1 }, { id: 'shared-petal', purpose: 'DECORATION', bytes: 1 }] },
        frameSubmission: { create: async ({ data }: { data: typeof immutable }) => (current.active = { ...data, id: 'revision-2' }) },
        frameAssetReference: { createMany: async ({ data }: { data: Array<{ assetId: string }> }) => { current.references.push(...data) }, deleteMany: async () => {} },
        studioProject: { update: async ({ data }: { data: typeof initial.project }) => { Object.assign(current.project, data) } },
        avatarFrame: { update: async ({ data }: { data: typeof initial.frame }) => { Object.assign(current.frame, data); current.frame.updatedAt = new Date(time.getTime()+1) } },
        adminActionLog: { create: async ({ data }: { data: object }) => { if (failLog) throw Error('audit failed'); current.audit.push(data) } },
      }) } catch (error) { current = before; throw error }
      if (ambiguousAfterCommit) throw Error('database transport failed after commit')
      return result
    },
  }
  const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown }
  const previous = loader._load
  loader._load = function (name, ...rest) {
    if (name === '@/lib/prisma') return { prisma: db }
    if (name === '@/lib/studio/frame-review') return { requireReviewAuthority: async (_tx: unknown, adminId: string) => assert.equal(adminId, 'admin') }
    if (name === '@/lib/studio/frame-assets') return { storePrivateFrameAsset: async (owner: string, _: File, purpose: string) => {
      staged++; assert.equal(owner, 'creator')
      return { id: purpose === 'ORIGINAL' ? 'new-body' : 'new-final' }
    } }
    if (name === '@/lib/tencent-cos') return {
      uploadToCos: async ({ key }: { key: string }) => {
        uploaded.push(key)
        if (staleAtPublish) current.project.version = 2
        return 'https://new.invalid/' + key
      },
      deleteFromCos: async (key: string) => { removed.push(key) },
    }
    return previous.call(this, name, ...rest)
  }
  const { replaceApprovedFrameSource } = await import('../lib/studio/admin-replace-frame-source').finally(() => { loader._load = previous })
  const payload = { adminId: 'admin', frameId: 'frame', expectedVersion: time.toISOString(), expectedRevision: 'approval', reason: 'correct BODY',
    original: new File(['original'], 'body.png'), final: new File(['render'], 'final.png') }
  current.project.version = 2
  await assert.rejects(replaceApprovedFrameSource(payload), /SOURCE_VERSION_CHANGED/)
  assert.equal(staged, 0)
  current.project.version = 1
  staleAtPublish = true
  await assert.rejects(replaceApprovedFrameSource(payload), /SOURCE_VERSION_CHANGED/)
  assert.deepEqual(removed, [uploaded[0]])
  assert.equal(current.frame.storageKey, 'old-public')
  staleAtPublish = false
  current.project.version = 1
  failLog = true
  await assert.rejects(replaceApprovedFrameSource(payload), /audit failed/)
  assert.deepEqual(current, initial)
  failLog = false
  assert.deepEqual(await replaceApprovedFrameSource(payload), { revisionId: 'revision-2', version: 2 })
  assert.equal(current.project.version, 2)
  assert.deepEqual(current.project.data.layers.map(l => l.assetId), ['new-body', 'shared-petal'])
  assert.deepEqual(current.active.document, current.project.data)
  assert.equal(current.active.finalAssetId, 'new-final')
  assert.equal(current.activeSubmissionId, 'revision-2')
  assert.match(current.frame.imageUrl, /^https:\/\/new\.invalid\//)
  assert.ok(current.references.some(ref => ref.assetId === 'new-body'))
  assert.ok(current.references.some(ref => ref.assetId === 'shared-petal'))
  assert.deepEqual(immutable.document.layers.map(l => l.assetId), ['old-body', 'shared-petal'])
  assert.equal(immutable.finalAssetId, 'old-final')
  const stagedAfterCommit = staged
  await assert.rejects(replaceApprovedFrameSource(payload), /SOURCE_VERSION_CHANGED/)
  assert.equal(staged, stagedAfterCommit)
  assert.deepEqual(removed, [uploaded[0]], 'no historical or successfully published key is deleted')
  current = structuredClone(initial)
  ambiguousAfterCommit = true
  await assert.rejects(replaceApprovedFrameSource(payload), /database transport failed after commit/)
  assert.equal(current.activeSubmissionId, 'revision-2')
  assert.equal(current.frame.storageKey, uploaded.at(-1))
  assert.deepEqual(removed, [uploaded[0]], 'an ambiguous database outcome cannot delete a live candidate')
})
