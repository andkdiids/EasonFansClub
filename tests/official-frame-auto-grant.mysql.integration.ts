import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { evaluateOfficialAvatarFramesForUser } from '../lib/official-frame-event'
import { officialFrameDiagnosticsKey, runOfficialAvatarFrameJob } from '../lib/official-frame-job'
import { grantAvatarFrameWithDb } from '../lib/avatar-frame-service'

const url = process.env.FRAME_MARKET_DATABASE_URL
if (!url || !['127.0.0.1', 'localhost', 'mysql'].includes(new URL(url).hostname)
  || !/(qa|test)/i.test(new URL(url).pathname)) throw Error('ISOLATED_FRAME_DATABASE_REQUIRED')
const db = new PrismaClient({ datasourceUrl: url })

test('committed evidence and historical compensation grant exactly once without changing equipment', async () => {
  const tag = randomUUID().replaceAll('-', '')
  const users = ['live', 'history', 'previous', 'excluded', 'without'].map(key => `qa-${key}-${tag}`)
  const [live, history, previous, excluded, without] = users
  const frameId = `00-test-official-${tag}`
  const now = new Date('2026-12-25T09:00:00.000Z')
  const time = () => now
  const scope = { avatarFrameId: frameId, userId: { in: users } }
  try {
    await db.user.createMany({ data: users.map(id => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'test-only',
    })) })
    await db.avatarFrame.create({ data: {
      id: frameId, name: 'QA official condition', imageUrl: '/test-frame.png', storageKey: `qa/${tag}`,
      defaultValidityType: 'DAYS', defaultValidityDays: 7,
      officialOffer: {
        mode: 'CONDITIONAL_AUTO', rotation: 'ALL', visible: false, enabled: true,
        conditions: [{ kind: 'CHECKIN_DATE', date: '2026-12-25' }],
        eligibility: { from: '2026-12-25T00:00:00+08:00', until: '2026-12-26T00:00:00+08:00' },
        claims: { from: '2026-12-25T00:00:00+08:00', until: '2026-12-26T00:00:00+08:00' },
      },
    } })
    await db.checkIn.createMany({ data: [live, history, previous, excluded].map(userId => ({
      userId, checkDate: new Date('2026-12-24T16:00:00.000Z'), checkinDateKey: '2026-12-25',
      createdAt: userId === excluded ? new Date('2026-12-24T15:59:59.000Z') : new Date('2026-12-25T01:00:00.000Z'),
    })) })
    const prior = await grantAvatarFrameWithDb(db, {
      userId: previous, avatarFrameId: frameId, sourceType: 'ADMIN_GRANT', idempotencyScope: 'qa:previous', grantedAt: now,
    })
    assert.equal((await evaluateOfficialAvatarFramesForUser(live, 'GAME', db, time)).granted, 0)
    assert.equal((await evaluateOfficialAvatarFramesForUser(without, 'CHECKIN', db, time)).granted, 0)
    assert.equal((await evaluateOfficialAvatarFramesForUser(excluded, 'CHECKIN', db, time)).granted, 0)
    const concurrent = await Promise.all(Array.from({ length: 5 }, () =>
      evaluateOfficialAvatarFramesForUser(live, 'CHECKIN', db, time)))
    assert.equal(concurrent.reduce((sum, result) => sum + result.granted, 0), 1)
    assert.ok(concurrent.every(result => result.failures === 0))
    const job = await runOfficialAvatarFrameJob(db, time)
    assert.equal(job.granted, 1)
    assert.equal(job.failures, 0)
    assert.equal((await runOfficialAvatarFrameJob(db, time)).granted, 0)
    const records = await db.userAvatarFrame.findMany({ where: scope, orderBy: { userId: 'asc' } })
    assert.deepEqual(records.map(row => row.userId).sort(), [live, history, previous].sort())
    for (const record of records) {
      assert.equal(record.expiresAt?.toISOString(), '2027-01-01T09:00:00.000Z')
      if (record.userId === previous) assert.equal(record.id, prior.recordId)
      else assert.equal(await db.notification.count({ where: { recipientId: record.userId, key: 'avatar-frame:' + record.id } }), 1)
    }
    assert.equal(await db.user.count({ where: { id: { in: users }, equippedAvatarFrameId: null } }), users.length)
    assert.ok(await db.siteSetting.findUnique({ where: { key: officialFrameDiagnosticsKey(frameId) } }))
  } finally {
    await db.userAvatarFrame.deleteMany({ where: scope })
    await db.avatarFrame.deleteMany({ where: { id: frameId } })
    await db.siteSetting.deleteMany({ where: { key: { in: [officialFrameDiagnosticsKey(frameId), 'worker.official-avatar-frame.' + frameId] } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.$disconnect()
  }
})

test('admin preview is read-only; confirmation is bound to the preview, admin and saved offer', async () => {
  const { advanceOfficialFrameBackfill, readOfficialFrameBackfill, startOfficialFrameBackfill } = await import('../lib/official-frame-backfill')
  const tag = randomUUID().replaceAll('-', '')
  const frameId = 'qa-admin-backfill-' + tag
  const [eligible, previous, excluded] = ['eligible', 'previous', 'excluded'].map(key => 'qa-' + key + '-' + tag)
  const ids = [eligible, previous, excluded]
  const now = new Date('2031-12-25T06:00:00Z')
  const clock = () => now
  const offer = {
    mode: 'CONDITIONAL_AUTO', rotation: 'ALL', visible: false, enabled: true,
    conditions: [{ kind: 'CHECKIN_DATE', date: '2031-12-25' }],
    eligibility: { from: '2031-12-25T00:00:00+08:00', until: '2031-12-26T00:00:00+08:00' },
    claims: { from: '2031-12-25T00:00:00+08:00', until: '2031-12-26T00:00:00+08:00' },
  }
  try {
    await db.user.createMany({ data: ids.map(id => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'test-only' })) })
    await db.avatarFrame.create({ data: { id: frameId, name: 'QA preview', imageUrl: '/qa.png', storageKey: 'qa/' + tag,
      officialOffer: offer, defaultValidityType: 'DAYS', defaultValidityDays: 7 } })
    await db.checkIn.createMany({ data: ids.map(userId => ({
      userId, checkDate: new Date('2031-12-24T16:00:00Z'), checkinDateKey: '2031-12-25',
      createdAt: userId === excluded ? new Date('2031-12-24T15:59:59Z') : now,
    })) })
    const prior = await grantAvatarFrameWithDb(db, { userId: previous, avatarFrameId: frameId, sourceType: 'ADMIN_GRANT',
      idempotencyScope: 'qa:manual-prior', grantedAt: now })
    const first = await startOfficialFrameBackfill(frameId, 'qa-admin', { action: 'preview' }, db, now)
    await assert.rejects(startOfficialFrameBackfill(frameId, 'qa-admin', { action: 'confirm', previewId: first.id }, db, now), /PREVIEW_REQUIRED/)
    await Promise.all([advanceOfficialFrameBackfill(frameId, db, clock), advanceOfficialFrameBackfill(frameId, db, clock)])
    const preview = await readOfficialFrameBackfill(frameId, db)
    assert.equal(preview?.phase, 'ready')
    assert.equal(preview?.eligible, 1)
    assert.equal(await db.userAvatarFrame.count({ where: { avatarFrameId: frameId } }), 1)
    assert.equal(await db.notification.count({ where: { recipientId: eligible } }), 0)
    await assert.rejects(startOfficialFrameBackfill(frameId, 'other-admin', { action: 'confirm', previewId: first.id }, db, now), /PREVIEW_REQUIRED/)
    await db.avatarFrame.update({ where: { id: frameId }, data: { defaultValidityDays: 8 } })
    await assert.rejects(startOfficialFrameBackfill(frameId, 'qa-admin', { action: 'confirm', previewId: first.id }, db, now), /PREVIEW_REQUIRED/)
    await db.avatarFrame.update({ where: { id: frameId }, data: { defaultValidityDays: 7 } })
    const confirmation = { action: 'confirm' as const, previewId: first.id }
    assert.equal((await startOfficialFrameBackfill(frameId, 'qa-admin', confirmation, db, now)).phase, 'granting')
    assert.equal((await startOfficialFrameBackfill(frameId, 'qa-admin', confirmation, db, now)).phase, 'granting')
    await Promise.all([advanceOfficialFrameBackfill(frameId, db, clock), advanceOfficialFrameBackfill(frameId, db, clock)])
    const result = await readOfficialFrameBackfill(frameId, db)
    assert.equal(result?.phase, 'complete')
    assert.equal(result?.granted, 1)
    assert.equal(result?.previewCount, 1)
    const records = await db.userAvatarFrame.findMany({ where: { avatarFrameId: frameId } })
    assert.equal(records.length, 2)
    assert.ok(records.some(row => row.id === prior.recordId))
    const granted = records.find(row => row.userId === eligible)
    assert.equal(granted?.expiresAt?.toISOString(), '2032-01-01T06:00:00.000Z')
    assert.equal(await db.notification.count({ where: { recipientId: eligible, key: 'avatar-frame:' + granted?.id } }), 1)
    assert.equal(await db.user.count({ where: { id: { in: ids }, equippedAvatarFrameId: null } }), ids.length)
  } finally {
    await db.userAvatarFrame.deleteMany({ where: { avatarFrameId: frameId } })
    await db.avatarFrame.deleteMany({ where: { id: frameId } })
    await db.siteSetting.deleteMany({ where: { key: 'worker.official-avatar-frame.manual.' + frameId } })
    await db.user.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  }
})
