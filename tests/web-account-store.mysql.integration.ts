import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createWebAccountHandle, deriveWebAccountEnrollmentHandle, digestWebAccountHandle } from '../lib/web-account-session-fence'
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
    const view = (generation: string) => ({ containerId: group.id, generation })
    const store = createWebAccountStore(db, async (tx, entry) => !(await tx.accountSecurityLog.findFirst({
      where: { userId: entry.userId, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: { gt: entry.authenticatedAt } }, select: { id: true },
    })), () => now)

    assert.equal(await store.resolve(createWebAccountHandle().handle), null)
    assert.equal(await store.resolve(detached.handle), null)
    assert.deepEqual(await store.resolveRecovery(detached.handle), { containerId: another.id, generation: another.generation })
    assert.equal(await store.resolveRecovery(fixture.handle), null)
    assert.equal(await store.resolveRecovery(createWebAccountHandle().handle), null)
    assert.equal((await store.switch(fixture.handle, view('1'), foreign.id)).code, 'SLOT_NOT_AVAILABLE')
    assert.equal((await store.switch(fixture.handle, view('1'), sc.id)).code, 'REAUTH_REQUIRED')
    const pinned = await store.admitWrite(fixture.handle, view('1'))
    assert.equal(pinned.code, 'ADMITTED')
    assert.equal('actor' in pinned && pinned.actor?.userId, a)

    const parallel = await Promise.all(Array.from({ length: 8 }, () => store.switch(fixture.handle, view('1'), sb.id)))
    assert.equal(parallel.filter(result => result.code === 'SWITCHED').length, 1)
    assert.equal(parallel.filter(result => result.code === 'STALE_ACCOUNT_VIEW').length, 7)
    assert.deepEqual(await store.resolve(fixture.handle), { containerId: group.id, slotId: sb.id, userId: b, generation: 2 })
    assert.equal((await store.admitWrite(fixture.handle, view('1'))).code, 'STALE_ACCOUNT_VIEW')
    assert.equal('actor' in pinned && pinned.actor?.userId, a)
    assert.equal((await store.switch(fixture.handle, view('2'), sb.id)).code, 'SWITCHED')
    assert.equal((await store.resolve(fixture.handle))?.generation, 2)
    await db.accountSecurityLog.create({ data: { userId: b, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: now } })
    assert.equal(await store.resolve(fixture.handle), null)
    assert.deepEqual(await store.resolveRecovery(fixture.handle), { containerId: group.id, generation: 2 })
    assert.equal((await store.switch(fixture.handle, view('2'), sb.id)).code, 'REAUTH_REQUIRED')
    assert.equal((await store.switch(fixture.handle, view('2'), sa.id)).code, 'SWITCHED')
    assert.equal((await store.resolve(fixture.handle))?.userId, a)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { activeSlotId: foreign.id } })
    assert.equal(await store.resolve(fixture.handle), null)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { revokedAt: now } })
    assert.equal(await store.resolveRecovery(fixture.handle), null)
    assert.equal((await store.switch(fixture.handle, view('3'), sa.id)).code, 'AUTH_REQUIRED')
  } finally {
    await db.webAccountContainer.deleteMany({ where: { handleDigest: { in: [fixture.digest, detached.digest] } } })
    await db.user.deleteMany({ where: { id: { in: [a, b, c] } } })
    await db.$disconnect()
  }
})


test('synthetic account lifecycle stays within one browser and expires without credential reuse', { skip: !isolated, timeout: 45_000 }, async () => {
  const db = new PrismaClient({ datasources: { db: { url } } })
  const start = new Date('2098-03-13T04:00:00.000Z').getTime()
  let tick = start
  const clock = () => new Date(tick)
  const a = 'synthetic-web-lifecycle-a'
  const b = 'synthetic-web-lifecycle-b'
  const c = 'synthetic-web-lifecycle-c'
  const receipts: Array<{ containerId: string }> = []
  const login = (userId: string) => ({ userId, authenticatedAt: clock(), expiresAt: new Date(tick + 600_000) })
  try {
    await db.user.createMany({ data: [a, b, c].map(id => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    const store = createWebAccountStore(db, async () => true, clock)
    const group = await store.establish(login(a), 900)
    assert.equal(group.code, 'ESTABLISHED')
    if (group.code !== 'ESTABLISHED') throw new Error('fixture setup failed')
    receipts.push(group.actor)
    const view = (generation: number) => ({ containerId: group.actor.containerId, generation: String(generation) })
    assert.equal((await store.admitWrite(group.handle, view(1))).code, 'ADMITTED')
    const unrelated = await store.establish(login(c), 900)
    if (unrelated.code !== 'ESTABLISHED') throw new Error('fixture setup failed')
    receipts.push(unrelated.actor)
    assert.equal((await store.admitWrite(unrelated.handle, view(1))).code, 'STALE_ACCOUNT_VIEW')
    assert.equal((await store.remove(unrelated.handle, view(1), 'all')).code, 'STALE_ACCOUNT_VIEW')
    const results = await Promise.all([b,c].map(userId => store.addOrReverify(group.handle, view(1), login(userId), 2)))
    assert.equal(results.filter(x => x.code === 'SAVED').length, 1)
    assert.equal(results.filter(x => x.code === 'STALE_ACCOUNT_VIEW').length, 1)
    const active = results.find(x => x.code === 'SAVED')
    if (!active || active.code !== 'SAVED') throw new Error('parallel fixture setup failed')
    const state = await store.list(group.handle)
    assert.equal(state?.container.activeSlotId, active.actor.slotId)
    assert.deepEqual(state?.slots.map(x => [x.user.id, x.isValid]), [[active.actor.userId, true], [a, true]])
    assert.equal((await store.addOrReverify(group.handle, view(2), login(a), 2, active.actor.slotId)).code, 'SLOT_NOT_AVAILABLE')
    const notSaved = active.actor.userId === b ? c : b
    assert.equal((await store.addOrReverify(group.handle, view(2), login(notSaved), 2)).code, 'LIMIT_REACHED')
    tick += 100
    const refreshed = await store.addOrReverify(group.handle, view(2), login(active.actor.userId), 2)
    if (refreshed.code !== 'SAVED') throw new Error('expected already saved slot')
    assert.equal(refreshed.actor.slotId, active.actor.slotId)
    assert.equal(refreshed.actor.generation, 3)
    const old = login(active.actor.userId)
    tick += 100
    const removed = await store.remove(group.handle, view(3), 'active')
    assert.deepEqual(removed, { code: 'REMOVED', activeSlotId: null, generation: 4 })
    assert.deepEqual(await store.resolveRecovery(group.handle), { containerId: group.actor.containerId, generation: 4 })
    assert.equal(await store.resolve(group.handle), null)
    assert.equal((await store.addOrReverify(group.handle, view(4), login(notSaved), 2)).code, 'AUTH_REQUIRED')
    assert.equal((await store.switch(group.handle, view(4), group.actor.slotId)).code, 'SWITCHED')
    assert.equal((await store.addOrReverify(group.handle, view(5), old, 2)).code, 'REAUTH_REQUIRED')
    tick += 1
    assert.equal((await store.addOrReverify(group.handle, view(5), login(active.actor.userId), 2)).code, 'SAVED')
    assert.equal((await store.remove(group.handle, view(6), 'all')).code, 'LOGGED_OUT')
    assert.equal(await store.resolve(group.handle), null)
    assert.equal((await store.resolve(unrelated.handle))?.userId, c)
    tick = start + 900_000
    assert.equal(await store.resolve(unrelated.handle), null)
    assert.equal(await store.resolveRecovery(unrelated.handle), null)
  } finally {
    await db.webAccountContainer.deleteMany({ where: { id: { in: receipts.map(x => x.containerId) } } })
    await db.user.deleteMany({ where: { id: { in: [a, b, c] } } })
    await db.$disconnect()
  }
})

test('eight simultaneous enrollment attempts converge into one browser group, and old proof cannot reopen a changed or revoked group', {skip:!isolated,timeout:45000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const now=new Date('2098-04-01T00:00:00Z')
  const a='synthetic-enrollment-a',b='synthetic-enrollment-b'
  const proof={userId:a,authenticatedAt:now,expiresAt:new Date(now.getTime()+600000)}
  const handle=deriveWebAccountEnrollmentHandle(proof,'https://ecfc.fans','fixture-only-secret-0123456789abcdef')!
  const digest=digestWebAccountHandle(handle)!
  try {
    await db.user.createMany({data:[a,b].map(id=>({id,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-only'}))})
    const store=createWebAccountStore(db,async()=>true,()=>now)
    const results=await Promise.all(Array.from({length:8},()=>store.establish(proof,900,handle)))
    assert.equal(results.filter(result=>result.code==='ESTABLISHED').length,8)
    const success=results[0]
    if(success.code!=='ESTABLISHED')throw Error('missing initial group')
    for(const result of results){assert.equal(result.code,'ESTABLISHED');if(result.code==='ESTABLISHED'){assert.equal(result.handle,handle);assert.deepEqual(result.actor,success.actor);assert.equal(result.expiresAt.getTime(),success.expiresAt.getTime())}}
    assert.equal(await db.webAccountContainer.count({where:{handleDigest:digest}}),1)
    assert.equal(await db.webAccountSlot.count({where:{containerId:success.actor.containerId}}),1)
    const added=await store.addOrReverify(handle,{containerId:success.actor.containerId,generation:'1'},{...proof,userId:b},5)
    assert.equal(added.code,'SAVED')
    assert.equal((await store.establish(proof,900,handle)).code,'STALE_ACCOUNT_VIEW')
    assert.equal((await store.remove(handle,{containerId:success.actor.containerId,generation:'2'},'all')).code,'LOGGED_OUT')
    assert.equal((await store.establish(proof,900,handle)).code,'STALE_ACCOUNT_VIEW')
    assert.equal(await store.resolve(handle),null)
  }finally{await db.webAccountContainer.deleteMany({where:{handleDigest:digest}});await db.user.deleteMany({where:{id:{in:[a,b]}}});await db.$disconnect()}
})
