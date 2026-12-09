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
