import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createWebAccountHandle } from '../lib/web-account-session-fence'
import { createWebAccountStore } from '../lib/web-account-store'

const url = process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed = url ? new URL(url) : null
const isolated = parsed?.hostname === '127.0.0.1' && parsed.pathname === '/ecfc_web_account_qa'

test('isolated Web containers accept only their own valid slots; parallel switches pin original actors', { skip: !isolated, timeout: 45_000 }, async () => {
  const db = new PrismaClient({ datasources: { db: { url } } })
  const now = new Date('2098-02-13T04:00:00.000Z')
  const past = new Date(now.getTime() - 3600000)
  const later = new Date(now.getTime() + 3600000)
  const expired = new Date(now.getTime() - 1)
  const a = 'synthetic-web-account-a'
  const b = 'synthetic-web-account-b'
  const c = 'synthetic-web-account-c'
  const detached = createWebAccountHandle()
  const fixture = createWebAccountHandle()
  try {
    await db.user.createMany({ data: [a, b, c].map(id => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    const group = await db.webAccountContainer.create({ data: { handleDigest: fixture.digest, expiresAt: later } })
    const another = await db.webAccountContainer.create({ data: { handleDigest: detached.digest, expiresAt: later } })
    const slot = async (containerId: string, userId: string, expiresAt = later) =>
      db.webAccountSlot.create({ data: { containerId, userId, authenticatedAt: past, expiresAt, lastUsedAt: past } })
    const sa = await slot(group.id, a)
    const sb = await slot(group.id, b)
    const sc = await slot(group.id, c, expired)
    const foreign = await slot(another.id, c)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { activeSlotId: sa.id } })
    const store = createWebAccountStore(db, async (tx, entry) => !(await tx.accountSecurityLog.findFirst({
      where: { userId: entry.userId, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: { gt: entry.authenticatedAt } }, select: { id: true },
    })), () => now)

    assert.equal(await store.resolve(createWebAccountHandle().handle), null)
    assert.equal(await store.resolve(detached.handle), null)
    assert.equal((await store.switch(fixture.handle, '1', foreign.id)).code, 'SLOT_NOT_AVAILABLE')
    assert.equal((await store.switch(fixture.handle, '1', sc.id)).code, 'REAUTH_REQUIRED')
    const pinned = await store.admitWrite(fixture.handle, '1')
    assert.equal(pinned.code, 'ADMITTED')
    assert.equal('actor' in pinned && pinned.actor?.userId, a)

    const parallel = await Promise.all(Array.from({ length: 8 }, () => store.switch(fixture.handle, '1', sb.id)))
    assert.equal(parallel.filter(result => result.code === 'SWITCHED').length, 1)
    assert.equal(parallel.filter(result => result.code === 'STALE_ACCOUNT_VIEW').length, 7)
    assert.deepEqual(await store.resolve(fixture.handle), { containerId: group.id, slotId: sb.id, userId: b, generation: 2 })
    assert.equal((await store.admitWrite(fixture.handle, '1')).code, 'STALE_ACCOUNT_VIEW')
    assert.equal('actor' in pinned && pinned.actor?.userId, a)
    assert.equal((await store.switch(fixture.handle, '2', sb.id)).code, 'SWITCHED')
    assert.equal((await store.resolve(fixture.handle))?.generation, 2)
    await db.accountSecurityLog.create({ data: { userId: b, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: now } })
    assert.equal(await store.resolve(fixture.handle), null)
    assert.equal((await store.switch(fixture.handle, '2', sb.id)).code, 'REAUTH_REQUIRED')
    assert.equal((await store.switch(fixture.handle, '2', sa.id)).code, 'SWITCHED')
    assert.equal((await store.resolve(fixture.handle))?.userId, a)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { activeSlotId: foreign.id } })
    assert.equal(await store.resolve(fixture.handle), null)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { revokedAt: now } })
    assert.equal((await store.switch(fixture.handle, '3', sa.id)).code, 'AUTH_REQUIRED')
  } finally {
    await db.webAccountContainer.deleteMany({ where: { handleDigest: { in: [fixture.digest, detached.digest] } } })
    await db.user.deleteMany({ where: { id: { in: [a, b, c] } } })
    await db.$disconnect()
  }
})
