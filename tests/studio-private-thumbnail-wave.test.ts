import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createStudioReadWave } from '../lib/studio/thumbnail-read-wave'

test('24 permissions coalesce separately in each wave, never after a query starts', async () => {
  let count = 0
  const read = createStudioReadWave(async ids => { count++; return ids.map(id => ({ id })) }, r => r.id)
  const ids = Array.from({ length: 24 }, (_, i) => 'group/' + i)
  await Promise.all(ids.map(read))
  await Promise.all(ids.map(read))
  assert.equal(count, 2)
  let release!: () => void
  let start!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const entered = new Promise<void>(resolve => { start = resolve })
  let waves = 0
  const revoked = createStudioReadWave(async keys => {
    if (++waves !== 1) return []
    start()
    await gate
    return keys.map(id => ({ id }))
  }, r => r.id, 1)
  const first = revoked('viewer/project')
  await entered
  assert.equal(await revoked('viewer/project'), null)
  release()
  assert.deepEqual(await first, { id: 'viewer/project' })
})

test('fresh Studio authority and revocation on isolated primary MySQL', { skip: process.env.STUDIO_THUMBNAIL_MYSQL_QA !== '1' }, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '3306')
  assert.equal(url.pathname, '/ecfc_studio_thumbnail_qa')
  const [{ prisma }, { readPrivateThumbnailAuthority }] = await Promise.all([
    import('../lib/prisma'), import('../lib/studio/private-thumbnail-store'),
  ])
  const add = async () => {
    const id = 'qa-' + randomUUID()
    return prisma.user.create({ data: { id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolation', Profile: { create: { displayName: id } } } })
  }
  const [owner, mod] = await Promise.all([add(), add()])
  try {
    const p = await prisma.studioProject.create({ data: { title: 'QA', toolSlug: 'beads', userId: owner.id, data: {} } })
    await prisma.adminPermission.create({ data: { userId: mod.id, permissionKey: 'studio_manage' } })
    const [asOwner, asMod] = await Promise.all([readPrivateThumbnailAuthority(p.id, owner.id), readPrivateThumbnailAuthority(p.id, mod.id)])
    assert.equal(asOwner?.row.userId, owner.id)
    assert.equal(asOwner?.canModerate, false)
    assert.equal(asMod?.canModerate, true)
    await prisma.adminPermission.updateMany({ where: { userId: mod.id }, data: { enabled: false } })
    assert.equal((await readPrivateThumbnailAuthority(p.id, mod.id))?.canModerate, false)
    await prisma.user.update({ where: { id: mod.id }, data: { status: 'BANNED' } })
    assert.equal(await readPrivateThumbnailAuthority(p.id, mod.id), null)
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, mod.id] } } })
    await prisma.$disconnect()
  }
})

test('older private thumbnail cannot attach after a separate DB client replaces pixels; withdrawal and grant revocation win mid-read', { skip: process.env.STUDIO_THUMBNAIL_MYSQL_QA !== '1', timeout: 15000 }, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '3306')
  assert.equal(url.pathname, '/ecfc_studio_thumbnail_qa')
  assert.equal(process.env.STUDIO_PRIVATE_THUMBNAIL_WRITES, undefined)
  const [{ PrismaClient }, { prisma }, { persistPrivateProjectThumbnail, readPrivateThumbnailAuthority }, { readGuardedStudioThumbnail }, { readStudioThumbnailSource, renderStudioThumbnail }] = await Promise.all([
    import('@prisma/client'), import('../lib/prisma'), import('../lib/studio/private-thumbnail-store'),
    import('../lib/studio/thumbnail-service'), import('../lib/studio/thumbnail-core'),
  ])
  const separate = new PrismaClient({ datasources: { db: { url: url.href } } })
  const ids: string[] = []
  const add = async () => {
    const id = 'qa-' + randomUUID()
    ids.push(id)
    return separate.user.create({ data: { id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolation', Profile: { create: { displayName: id } } } })
  }
  const pending = () => { let done!: () => void; const promise = new Promise<void>(resolve => { done = resolve }); return { promise, done } }
  try {
    const [owner, viewer] = await Promise.all([add(), add()])
    await separate.adminPermission.create({ data: { userId: viewer.id, permissionKey: 'studio_manage' } })
    const old = { version: 1, tool: 'beads', pattern: { width: 2, height: 1, palette: [{ hex: '#def' }], cells: [0, -1] } }
    const next = { ...old, pattern: { ...old.pattern, cells: [-1, 0] } }
    const expected = await separate.studioProject.create({ data: { title: 'Synthetic QA', toolSlug: 'beads', userId: owner.id, data: old } })
    const aEntered = pending()
    const unblockA = pending()
    const syntheticBytes = new Map<string, Buffer>()
    const allowedStore = {
      checkScopedHead: async (key: string) => syntheticBytes.has(key),
      putPrivateBytes: async (key: string, bytes: Buffer) => { syntheticBytes.set(key, bytes) },
    }
    const workA = persistPrivateProjectThumbnail({ ...expected, userActive: true }, {
      ...allowedStore,
      putPrivateBytes: async (key, bytes) => {
        aEntered.done()
        await unblockA.promise
        await allowedStore.putPrivateBytes(key, bytes)
      },
    })
    let newest
    try {
      await Promise.race([aEntered.promise, workA.then(() => { throw new Error('old thumbnail never reached isolated storage') })])
      newest = await separate.studioProject.update({ where: { id: expected.id }, data: { data: next, updatedAt: expected.updatedAt } })
      assert.equal(newest.updatedAt.getTime(), expected.updatedAt.getTime())
    } finally {
      unblockA.done()
      await workA
    }
    assert.deepEqual(await workA, { saved: false, reason: 'source-changed' })
    assert.ok(newest)
    assert.equal((await persistPrivateProjectThumbnail({ ...newest, userActive: true }, allowedStore)).saved, true)
    const pixels = readStudioThumbnailSource(next)
    assert.ok(pixels.ok)
    const { digest } = await renderStudioThumbnail(pixels)
    const current = await separate.studioProject.findUniqueOrThrow({ where: { id: expected.id } })
    assert.equal(current.thumbnailUrl, 'studio-thumb:v1:' + digest)
    assert.equal(current.updatedAt.getTime(), expected.updatedAt.getTime())
    assert.deepEqual(current.data, next)
    assert.equal((await persistPrivateProjectThumbnail({ ...current, userActive: true }, allowedStore)).reason, 'unchanged')

    const serveAsViewer = (readPrivateBytes: (key: string) => Promise<Buffer>) => readGuardedStudioThumbnail(
      { projectId: current.id, viewerId: viewer.id, digest },
      { readAuthority: readPrivateThumbnailAuthority, readPrivateBytes },
    )
    const get = async (key: string) => syntheticBytes.get(key) ?? Buffer.alloc(0)
    assert.equal((await serveAsViewer(get)).status, 200)
    const revokeAndRead = await serveAsViewer(async key => {
      await separate.adminPermission.updateMany({ where: { userId: viewer.id }, data: { enabled: false } })
      return get(key)
    })
    assert.equal(revokeAndRead.status, 404)
    await separate.studioProject.update({ where: { id: current.id }, data: { visibility: 'PUBLIC', reviewStatus: 'APPROVED' } })
    assert.equal((await serveAsViewer(get)).status, 200)
    const withdrawAndRead = await serveAsViewer(async key => {
      await separate.studioProject.update({ where: { id: current.id }, data: { visibility: 'PRIVATE' } })
      return get(key)
    })
    assert.equal(withdrawAndRead.status, 404)
  } finally {
    await separate.user.deleteMany({ where: { id: { in: ids } } })
    await Promise.all([prisma.$disconnect(), separate.$disconnect()])
  }
})


test('historical audit SELECT pages only approved, active, coverless projects from isolated MySQL', {
  skip: process.env.STUDIO_THUMBNAIL_MYSQL_QA !== '1', timeout: 15000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '3306')
  assert.equal(url.pathname, '/ecfc_studio_thumbnail_qa')
  const [{ PrismaClient }, { inspectMissingStudioThumbnailBatch, inspectMissingStudioThumbnailPage, inspectLegacyStudioThumbnailPage }, { createLegacyStudioCoverInspector }] = await Promise.all([
    import('@prisma/client'), import('../lib/studio/thumbnail-history-reader'),
    import('../lib/studio/thumbnail-history-legacy-cover'),
  ])
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  const id = 'hist-' + randomUUID()
  const cutoff = new Date('2026-01-02T00:00:00Z')
  const before = new Date('2026-01-01T00:00:00Z')
  const artwork = { version: 1, tool: 'beads', pattern: { width: 1, height: 1, palette: [{ hex: '#abc' }], cells: [0] } }
  const base = { title: 'Synthetic history', toolSlug: 'beads', userId: id, visibility: 'PUBLIC' as const,
    reviewStatus: 'APPROVED' as const, createdAt: before, data: artwork }
  try {
    await db.user.create({ data: { id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolation', status: 'ACTIVE' } })
    await db.studioProject.createMany({ data: [
      { ...base, id: id + '-a-private', visibility: 'PRIVATE' },
      { ...base, id: id + '-b-pending', reviewStatus: 'PENDING' },
      { ...base, id: id + '-c-existing', physicalCoverImage: '/not-to-be-overwritten.png' },
      { ...base, id: id + '-d-future', createdAt: new Date('2026-01-03T00:00:00Z') },
      { ...base, id: id + '-e-good' },
      { ...base, id: id + '-f-malformed', data: {} },
    ] })
    const first = await inspectMissingStudioThumbnailPage(db, { cutoff, afterId: id, limit: 1 })
    assert.equal(first.next, id + '-e-good')
    assert.equal(first.counts.eligible, 1)
    const second = await inspectMissingStudioThumbnailPage(db, { cutoff, afterId: first.next, limit: 25 })
    assert.equal(second.next, null)
    assert.equal(second.counts['missing-original'], 1)
    assert.equal(Object.values(second.counts).reduce((sum, count) => sum + count, 0), 1)
    const partial = await inspectMissingStudioThumbnailBatch(db, { cutoff, afterId: id, pageSize: 1, maxPages: 1 })
    assert.equal(partial.complete, false)
    assert.equal(partial.counts.eligible, 1)
    assert.equal(partial.next, first.next)
    const resumed = await inspectMissingStudioThumbnailBatch(db, { cutoff, afterId: partial.next!, maxPages: 1 })
    assert.equal(resumed.complete, true)
    assert.equal(resumed.counts['missing-original'], 1)
    await assert.rejects(inspectMissingStudioThumbnailBatch(db, { cutoff, maxPages: 21 }), /batch limit/)
    const mediaBase = 'https://media.example.invalid/public'
    const key = 'studio/projects/' + id + '/' + id + '-g-generated/' + 'a'.repeat(24) + '.webp'
    await db.studioProject.create({ data: { ...base, id: id + '-g-generated', thumbnailUrl: mediaBase + '/' + key } })
    const checkedKeys: string[] = []
    const inspect = createLegacyStudioCoverInspector([mediaBase], async key => { checkedKeys.push(key); return 'missing' })
    const legacy = await inspectLegacyStudioThumbnailPage(db, inspect, { cutoff, afterId: id })
    assert.deepEqual(legacy.counts, { 'confirmed-missing': 1, 'no-cover': 0, present: 0, unverified: 1 })
    assert.deepEqual(checkedKeys, [key])
    assert.equal(legacy.next, null)
    await db.user.update({ where: { id }, data: { status: 'BANNED' } })
    const hidden = await inspectMissingStudioThumbnailPage(db, { cutoff, afterId: id })
    assert.equal(Object.values(hidden.counts).reduce((sum, count) => sum + count, 0), 0)
    const unchanged = await db.studioProject.findUniqueOrThrow({ where: { id: id + '-e-good' } })
    assert.equal(unchanged.thumbnailUrl, null)
    assert.deepEqual(unchanged.data, artwork)
  } finally {
    await db.user.deleteMany({ where: { id } })
    await db.$disconnect()
  }
})


test('history repair CAS preserves newer covers and source, active-owner gate and one attachment in isolated MySQL', {
  skip: process.env.STUDIO_THUMBNAIL_MYSQL_QA !== '1', timeout: 15000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '3306')
  assert.equal(url.pathname, '/ecfc_studio_thumbnail_qa')
  assert.ok(![...url.searchParams.keys()].some(key => ['socket', 'host', 'port', 'database'].includes(key.toLowerCase())))
  const [{ PrismaClient }, { readStudioThumbnailSource, sourceDigest, thumbnailMarker },
    { attachStudioHistoryDerivativeIfCurrent }] = await Promise.all([
      import('@prisma/client'), import('../lib/studio/thumbnail-core'), import('../lib/studio/thumbnail-history-repair-store'),
    ])
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  const second = new PrismaClient({ datasources: { db: { url: url.href } } })
  const owner = 'hist-repair-' + randomUUID()
  const before = new Date('2026-01-01T00:00:00.000Z')
  const cutoff = new Date('2026-01-02T00:00:00.000Z')
  const art = (hex: string) => ({ version: 1, tool: 'beads', pattern: { width: 1, height: 1, palette: [{ hex }], cells: [0] } })
  const original = readStudioThumbnailSource(art('#abc'))
  assert.ok(original.ok)
  const marker = thumbnailMarker('b'.repeat(64))
  const blank = { toolSlug: 'beads', userId: owner, visibility: 'PUBLIC' as const, reviewStatus: 'APPROVED' as const,
    createdAt: before, updatedAt: before, physicalCoverImage: '', thumbnailUrl: null }
  const snapshot = (suffix: string) => ({
    ...blank, id: owner + suffix, marker, cutoff, userActive: true, sourceHash: sourceDigest(original),
  })
  try {
    await db.user.create({ data: { id: owner, username: owner, usernameNormalized: owner, nickname: owner, passwordHash: 'isolation', status: 'ACTIVE' } })
    await db.studioProject.createMany({ data: ['-good', '-cover-race', '-source-race', '-owner-race'].map(suffix => ({
      ...blank, id: owner + suffix, title: 'Synthetic repair', data: art('#abc'),
    })) })
    await second.studioProject.update({ where: { id: owner + '-cover-race' }, data: { physicalCoverImage: ' ', updatedAt: before } })
    await second.studioProject.update({ where: { id: owner + '-source-race' }, data: { data: art('#896'), updatedAt: before } })
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, snapshot('-cover-race')), false)
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, snapshot('-source-race')), false)
    const compared = await Promise.all([
      attachStudioHistoryDerivativeIfCurrent(db, snapshot('-good')),
      attachStudioHistoryDerivativeIfCurrent(second, snapshot('-good')),
    ])
    assert.deepEqual(compared.sort(), [false, true])
    const good = await db.studioProject.findUniqueOrThrow({ where: { id: owner + '-good' } })
    assert.equal(good.thumbnailUrl, marker)
    assert.equal(good.updatedAt.getTime(), before.getTime())
    assert.equal(good.physicalCoverImage, '')
    await second.user.update({ where: { id: owner }, data: { status: 'BANNED' } })
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, snapshot('-owner-race')), false)
    const unchanged = await db.studioProject.findMany({ where: { id: { in: [owner + '-cover-race', owner + '-source-race', owner + '-owner-race'] } } })
    assert.equal(unchanged.length, 3)
    assert.ok(unchanged.every(item => item.thumbnailUrl === null))
    assert.equal(unchanged.find(item => item.id.endsWith('-cover-race'))?.physicalCoverImage, ' ')
  } finally {
    await db.user.deleteMany({ where: { id: owner } })
    await Promise.all([db.$disconnect(), second.$disconnect()])
  }
})


test('one-project admin CAS and journal commit together and rollback together on isolated MySQL', {
  skip: process.env.STUDIO_THUMBNAIL_MYSQL_QA !== '1', timeout: 15000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '3306')
  assert.equal(url.pathname, '/ecfc_studio_thumbnail_qa')
  assert.ok(![...url.searchParams.keys()].some(key => ['socket', 'host', 'port', 'database'].includes(key.toLowerCase())))
  const [{ PrismaClient }, { readStudioThumbnailSource, sourceDigest, thumbnailMarker },
    { attachStudioHistoryDerivativeIfCurrent }] = await Promise.all([
      import('@prisma/client'), import('../lib/studio/thumbnail-core'), import('../lib/studio/thumbnail-history-repair-store'),
    ])
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  const owner = 'qa-repair-owner-' + randomUUID(), actor = 'qa-repair-actor-' + randomUUID()
  const before = new Date('2026-01-01T00:00:00.000Z'), cutoff = new Date('2026-01-02T00:00:00.000Z')
  const art = { version: 1, tool: 'beads', pattern: { width: 1, height: 1, palette: [{ hex: '#abc' }], cells: [0] } }
  const original = readStudioThumbnailSource(art)
  assert.ok(original.ok)
  const marker = thumbnailMarker('c'.repeat(64))
  const projectId = owner + '-project'
  const blank = { id: projectId, toolSlug: 'beads', userId: owner, visibility: 'PUBLIC' as const, reviewStatus: 'APPROVED' as const,
    createdAt: before, updatedAt: before, physicalCoverImage: '', thumbnailUrl: null }
  const expected = { ...blank, marker, cutoff, userActive: true, sourceHash: sourceDigest(original) }
  try {
    await db.user.createMany({ data: [owner, actor].map(id => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolation',
      status: 'ACTIVE' as const, role: id === actor ? 'SUPER_ADMIN' as const : 'USER' as const,
    })) })
    await db.studioProject.create({ data: { ...blank, title: 'Synthetic repair', data: art } })
    const noJournal = { $transaction: (work: (tx: unknown) => Promise<boolean>, options: { maxWait: number; timeout: number }) => db.$transaction(
      tx => work({
        $queryRaw: tx.$queryRaw.bind(tx), $executeRaw: tx.$executeRaw.bind(tx), studioProject: tx.studioProject,
        userOperationLog: { create: async () => { throw Error('synthetic forced journal failure') } },
      }), options,
    ) } as unknown as Parameters<typeof attachStudioHistoryDerivativeIfCurrent>[0]
    await assert.rejects(attachStudioHistoryDerivativeIfCurrent(noJournal, expected, actor), /forced journal failure/)
    assert.equal((await db.studioProject.findUniqueOrThrow({ where: { id: projectId } })).thumbnailUrl, null)
    assert.equal(await db.userOperationLog.count({ where: { targetId: projectId } }), 0)
    await db.user.update({ where: { id: actor }, data: { role: 'ADMIN' } })
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, expected, actor), false)
    await db.user.update({ where: { id: actor }, data: { role: 'SUPER_ADMIN' } })
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, expected, actor), true)
    assert.equal(await attachStudioHistoryDerivativeIfCurrent(db, expected, actor), false)
    const journal = await db.userOperationLog.findMany({ where: { targetId: projectId, action: 'STUDIO_THUMBNAIL_REPAIR' } })
    assert.equal(journal.length, 1); assert.equal(journal[0].operatorUserId, actor)
    assert.equal(journal[0].userId, owner); assert.equal((await db.studioProject.findUniqueOrThrow({ where: { id: projectId } })).thumbnailUrl, marker)
  } finally {
    await db.user.deleteMany({ where: { id: { in: [owner, actor] } } })
    await db.$disconnect()
  }
})
