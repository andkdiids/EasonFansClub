import { getShunTransferBadgeMetrics } from '../lib/shun-badge-progress'
import { listMyShunChallenges } from '../lib/shun-challenge-history'
import { shunIncomingWebPage, shunOutgoingWebDay } from '../lib/shun-web-records'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listShunDefenseLetters, readShunDefenseLetter } from '../lib/shun-defense-letters'
import { awardRegistrationFee, consumeRegistrationFee } from '../lib/registration-fee'
import { adjustRegistrationFeeBalance } from '../lib/admin-registration-fee-balance'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma'
import { clearSettledShunAccountData } from '../lib/admin-user-deletion'
import { openShunExclusiveChallenge, advanceShunExclusiveChallenge, getShunExclusiveChallenge } from '../lib/shun-exclusive-challenge'
import { defaultShunConfig } from '../lib/shun-config'
import { shunAttempt, shunStartExclusive, shunAdvanceExclusive, shunStatus } from '../lib/shun-master'
import { readShunDailyReceiveQuota } from '../lib/shun-daily-receive-limit'
import { runExclusiveDeadlineSweep } from '../lib/shun-notify-worker'
import { DEFAULT_SHUN_PACK } from '../lib/shun-pack-rules'
import { getShunPackOffer, inspectShunPackAccount, listShunPackReceipts, purchaseShunPack, readShunPackSettings, saveShunPackSettings, ShunPackPurchaseError } from '../lib/shun-pack-purchase'

const enabled = process.env.SHUN_PACK_MYSQL_QA === '1'
const qa = enabled ? test : test.skip

qa('isolated MySQL: six identical concurrent requests, different requests, stale offer and full rollback', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/ecfc_shun_pack_qa')
  const settingKey = 'shun-item-pack-v1'
  const oldSetting = await prisma.siteSetting.findUnique({ where: { key: settingKey } })
  assert.equal(oldSetting, null, 'fixture database must not contain existing pack settings')
  const flags = ['SHUN_ITEMS_ENABLED', 'SHUN_ITEM_PACK_ENABLED', 'SHUN_EXCLUSIVE_ENTRY_PAUSED']
  const previous = flags.map(name => process.env[name])
  delete process.env.SHUN_EXCLUSIVE_ENTRY_PAUSED
  let settingsCreated = false
  process.env.SHUN_ITEMS_ENABLED = 'true'
  process.env.SHUN_ITEM_PACK_ENABLED = 'true'
  const users: string[] = []
  let version: number | undefined
  async function createUser(points: number) {
    const username = 'shun-pack-qa:' + randomUUID()
    const user = await prisma.user.create({
      data: { username, usernameNormalized: username, nickname: username, points, passwordHash: 'fixture' },
      select: { id: true },
    })
    users.push(user.id)
    return user.id
  }
  const isPurchaseError = (code: string) => (error: unknown) =>
    error instanceof ShunPackPurchaseError && error.code === code
  try {
    assert.equal(await getShunPackOffer('fixture-not-signed-in'), null)
    const cfg = { ...DEFAULT_SHUN_PACK, enabled: true }
    const setting = await prisma.siteSetting.create({ data: { key: settingKey, value: JSON.stringify(cfg), group: 'shun' } })
    version = (await prisma.shunItemConfigVersion.create({
      data: { createdBy: 'test-fixture', enabled: true, rules: {} }, select: { version: true },
    })).version
    const userId = await createUser(148)
    const offer = await getShunPackOffer(userId)
    assert.equal(offer?.price, 74)
    assert.ok(offer)
    const key = randomUUID()
    const duplicates = await Promise.all(Array.from({ length: 6 }, () => purchaseShunPack(userId, key, offer.revision)))
    assert.equal(new Set(duplicates.map((result) => result.id)).size, 1)
    assert.equal(duplicates.filter((result) => !result.replayed).length, 1)
    assert.ok(duplicates.every((result) => result.balance === 74))
    const rows = await prisma.shunItemInventory.findMany({ where: { userId } })
    assert.equal(rows.reduce((sum, row) => sum + row.available, 0), 11)
    assert.ok(['GUESS_AFFECTION', 'TRUST', 'TARGET_FRIEND', 'DOUBLE_AMOUNT'].every((code) =>
      rows.some((row) => row.code === code && row.available >= 1)))
    assert.equal(await prisma.pointLog.count({ where: { userId, action: 'SHUN_ITEM_PACK_PURCHASE' } }), 1)
    const paid = await Promise.allSettled([
      purchaseShunPack(userId, randomUUID(), offer.revision),
      purchaseShunPack(userId, randomUUID(), offer.revision),
    ])
    assert.equal(paid.filter((result) => result.status === 'fulfilled').length, 1)
    const rejected = paid.find((result) => result.status === 'rejected')
    assert.ok(rejected?.status === 'rejected' && isPurchaseError('INSUFFICIENT')(rejected.reason))
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points, 0)
    assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId } }), 2)
    assert.equal((await getShunPackOffer(userId))?.quota.remaining, 1, 'insufficient purchase must not count')
    assert.equal((await prisma.shunItemEntry.aggregate({ where: { userId, type: 'PACK_AWARD' }, _sum: { availableDelta: true } }))._sum.availableDelta, 22)
    await prisma.siteSetting.update({ where: { id: setting.id }, data: { value: JSON.stringify({ ...cfg, price: 75 }) } })
    await assert.rejects(purchaseShunPack(userId, randomUUID(), offer.revision), isPurchaseError('OFFER_CHANGED'))
    assert.deepEqual((await purchaseShunPack(userId, key, offer.revision)).awards, duplicates[0].awards)
    const firstPage = await listShunPackReceipts(userId, undefined, 1)
    assert.equal(firstPage.receipts.length, 1)
    assert.ok(firstPage.nextCursor)
    const secondPage = await listShunPackReceipts(userId, firstPage.nextCursor, 1)
    assert.equal(secondPage.receipts.length, 1)
    assert.equal(secondPage.nextCursor, null)
    assert.notEqual(firstPage.receipts[0].id, secondPage.receipts[0].id)
    const originalReceipt = [...firstPage.receipts, ...secondPage.receipts].find(row => row.id === duplicates[0].id)
    assert.equal(originalReceipt?.price, 74)
    assert.deepEqual(originalReceipt?.awards, duplicates[0].awards)
    const outsider = await createUser(0)
    assert.deepEqual(await listShunPackReceipts(outsider, firstPage.nextCursor), { receipts: [], nextCursor: null })
    await assert.rejects(listShunPackReceipts(userId, 'invalid'), isPurchaseError('INVALID_REQUEST'))
    const fixtureChallenge = await prisma.shunExclusiveChallenge.create({ data: {
      actorId: userId, targetId: outsider, requestKey: randomUUID(), kind: 'TRUST', status: 'WAITING',
      day: '2026-12-10', initialChoice: 'SPLIT', actorChoice: 'SPLIT',
      actorHold: 7, targetHold: 7, expiresAt: new Date('2026-12-10T16:00:00.000Z'),
      retryAvailableAt: new Date('2026-12-10T16:00:00.000Z'),
    } })
    try {
      await assert.rejects(prisma.user.delete({ where: { id: outsider } }), { code: 'P2003' })
      assert.equal(await prisma.shunExclusiveChallenge.count({
        where: { id: fixtureChallenge.id, status: 'WAITING', expiresAt: { lte: new Date('2026-12-10T16:00:00.000Z') } },
      }), 1)
    } finally {
      await prisma.shunExclusiveChallenge.delete({ where: { id: fixtureChallenge.id } })
    }
    const weeklyBuyer = await createUser(1_000)
    const beforeMonday = new Date('2026-12-13T15:59:59.999Z')
    const monday = new Date('2026-12-13T16:00:00.000Z')
    const weeklyOffer = await getShunPackOffer(weeklyBuyer, beforeMonday)
    assert.ok(weeklyOffer)
    assert.deepEqual(weeklyOffer.quota, { weekKey: '2026-12-07', purchased: 0, remaining: 3, weeklyLimit: 3 })
    const weeklyKeys = Array.from({ length: 4 }, () => randomUUID())
    const attempts = await Promise.allSettled(weeklyKeys.map(key =>
      purchaseShunPack(weeklyBuyer, key, weeklyOffer.revision, () => beforeMonday)))
    assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 3)
    const denied = attempts.find(row => row.status === 'rejected')
    assert.ok(denied?.status === 'rejected' && isPurchaseError('WEEKLY_LIMIT')(denied.reason))
    assert.deepEqual(denied.reason.quota, { weekKey: '2026-12-07', purchased: 3, remaining: 0, weeklyLimit: 3 })
    const paidIndex = attempts.findIndex(row => row.status === 'fulfilled')
    const weeklyPaid = attempts[paidIndex]
    assert.ok(weeklyPaid?.status === 'fulfilled')
    const atCapReplay = await purchaseShunPack(weeklyBuyer, weeklyKeys[paidIndex], weeklyOffer.revision, () => beforeMonday)
    assert.equal(atCapReplay.id, weeklyPaid.value.id)
    assert.deepEqual(atCapReplay.awards, weeklyPaid.value.awards)
    assert.equal(atCapReplay.replayed, true)
    assert.equal(atCapReplay.quota.remaining, 0)
    assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: weeklyBuyer } }), 3)
    assert.equal(await prisma.pointLog.count({ where: { userId: weeklyBuyer, action: 'SHUN_ITEM_PACK_PURCHASE' } }), 3)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: weeklyBuyer } })).points, 1000 - 3 * weeklyOffer.price)
    const usedBeforeReset = await getShunPackOffer(weeklyBuyer, beforeMonday)
    assert.equal(usedBeforeReset?.quota.remaining, 0)
    const nextWeek = await purchaseShunPack(weeklyBuyer, randomUUID(), weeklyOffer.revision, () => monday)
    assert.deepEqual(nextWeek.quota, { weekKey: '2026-12-14', purchased: 1, remaining: 2, weeklyLimit: 3 })
    const nextWeekReplay = await purchaseShunPack(weeklyBuyer, weeklyKeys[paidIndex], weeklyOffer.revision, () => monday)
    assert.equal(nextWeekReplay.id, weeklyPaid.value.id)
    assert.equal(nextWeekReplay.quota.remaining, 2)
    assert.equal(await prisma.pointLog.count({ where: { userId: weeklyBuyer, action: 'SHUN_ITEM_PACK_PURCHASE' } }), 4)
    const quotaUid = await prisma.user.findUniqueOrThrow({ where: { id: weeklyBuyer }, select: { uid: true } })
    assert.deepEqual((await inspectShunPackAccount(quotaUid.uid, monday))?.quota, nextWeek.quota)
    const oldCap = await readShunPackSettings()
    const lowered = await saveShunPackSettings(weeklyBuyer, { ...oldCap.settings, weeklyLimit: 2 }, oldCap.revision)
    const reducedOffer = await getShunPackOffer(weeklyBuyer, beforeMonday)
    assert.ok(reducedOffer)
    assert.deepEqual(reducedOffer.quota, { weekKey: '2026-12-07', purchased: 3, remaining: 0, weeklyLimit: 2 })
    await assert.rejects(purchaseShunPack(weeklyBuyer, randomUUID(), reducedOffer.revision, () => beforeMonday),
      isPurchaseError('WEEKLY_LIMIT'))
    const afterAdminReplay = await purchaseShunPack(weeklyBuyer, weeklyKeys[paidIndex], weeklyOffer.revision, () => beforeMonday)
    assert.equal(afterAdminReplay.id, weeklyPaid.value.id)
    assert.equal(afterAdminReplay.quota.weeklyLimit, 2)
    assert.equal(await prisma.pointLog.count({ where: { userId: weeklyBuyer, action: 'SHUN_ITEM_PACK_PURCHASE' } }), 4)
    await saveShunPackSettings(weeklyBuyer, oldCap.settings, lowered.revision)
    const rollbackUser = await createUser(100)
    const newOffer = await getShunPackOffer(userId)
    assert.ok(newOffer)
    // A guaranteed award overflows an INT in strict MySQL. This is after
    // the guarded debit, so the balance, receipt and other items must roll back.
    await prisma.shunItemInventory.create({
      data: { userId: rollbackUser, code: 'GUESS_AFFECTION', available: 2_147_483_647 },
    })
    await assert.rejects(purchaseShunPack(rollbackUser, randomUUID(), newOffer.revision))
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: rollbackUser } })).points, 100)
    assert.equal(await prisma.pointLog.count({ where: { userId: rollbackUser } }), 0)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: rollbackUser } }), 0)
    assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: rollbackUser } }), 0)
    assert.equal((await getShunPackOffer(rollbackUser))?.quota.remaining, 3, 'returned transaction cannot use quota')
    assert.equal(await prisma.shunItemInventory.count({ where: { userId: rollbackUser } }), 1)
    const challenger = await createUser(100)
    const challengeTarget = await createUser(20)
    await purchaseShunPack(challenger, randomUUID(), (await getShunPackOffer(challenger))!.revision)
    const started = new Date('2026-12-10T10:00:00.000Z')
    const tx = <T>(run: (db: Prisma.TransactionClient) => Promise<T>) =>
      prisma.$transaction(run, { isolationLevel: 'ReadCommitted' })
    const action = { actorId: challenger, targetId: challengeTarget, kind: 'TRUST' as const, choice: 'KEEP', requestKey: randomUUID() }
    const admission = async () => ({ configVersion: version!, usedExtra: false })
    const start = await Promise.all([1, 2, 3].map(() => tx(db => openShunExclusiveChallenge(db, action, started, admission))))
    assert.equal(new Set(start.map(row => row.id)).size, 1)
    assert.equal('peerChoice' in start[0], false)
    assert.equal('opponentNickname' in start[0], false)
    const waitingHistory = await listMyShunChallenges(challenger)
    assert.ok(waitingHistory)
    assert.deepEqual(Object.keys(waitingHistory.challenges[0]).sort(), [
      'attemptRefunded', 'createdAt', 'expiresAt', 'id', 'kind', 'ownDelta', 'seat', 'settledAt', 'status',
    ])
    assert.equal(waitingHistory.challenges[0].ownDelta, null)
    assert.equal(waitingHistory.challenges[0].expiresAt.toISOString(), '2026-12-10T22:00:00.000Z')
    assert.equal(await listMyShunChallenges(outsider, start[0].id), null)
    assert.deepEqual((await listMyShunChallenges(outsider))?.challenges, [])
    const challengeId = start[0].id
    await assert.rejects(tx(db => getShunExclusiveChallenge(db, outsider, challengeId)), { code: 'NOT_FOUND' })
    const nickname = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id }, select: { nickname: true } })).nickname
    const spendable = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).points
    assert.equal(await spendable(challenger), 18)
    assert.equal(await spendable(challengeTarget), 13)
    await assert.rejects(tx(db => clearSettledShunAccountData(db, challengeTarget)), { message: 'SHUN_ESCROW_PENDING' })
    await assert.rejects(tx(db => adjustRegistrationFeeBalance(db, {
      userId: challengeTarget, targetPoints: 99, reason: 'QA held wallet',
    })), { message: 'SHUN_ESCROW_PENDING' })
    const owned = { userId: challengeTarget, action: 'ADMIN_ADJUST' as const, reason: 'QA held wallet', now: started }
    await assert.rejects(tx(db => consumeRegistrationFee(db, {
      ...owned, amount: 14, businessKey: 'qa-hold-too-much:' + challengeId,
    })), { message: 'REGISTRATION_FEE_INSUFFICIENT' })
    await tx(db => consumeRegistrationFee(db, { ...owned, amount: 3, businessKey: 'qa-hold-consume:' + challengeId }))
    assert.equal(await spendable(challengeTarget), 10)
    await tx(db => awardRegistrationFee(db, { ...owned, requestedAmount: 3, businessKey: 'qa-hold-award:' + challengeId }))
    assert.equal(await spendable(challengeTarget), 13)
    await assert.rejects(prisma.user.update({ where: { id: challenger }, data: { points: 2147483647 } }))
    assert.equal(await spendable(challenger), 18, 'outside awards cannot invalidate escrow headroom')
    const guards = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME IN ('User_guard_shun_headroom_insert', 'User_guard_shun_headroom_update')`
    assert.deepEqual(guards.map(row => row.name).sort(), ['User_guard_shun_headroom_insert', 'User_guard_shun_headroom_update'])
    await tx(async db => {
      const [{ mode }] = await db.$queryRaw<Array<{ mode: string }>>`SELECT @@session.sql_mode AS mode`
      try {
        await db.$executeRaw`SET SESSION sql_mode = ''`
        await assert.rejects(db.user.update({ where: { id: challenger }, data: { points: 2147483647 } }))
        assert.equal((await db.user.findUniqueOrThrow({ where: { id: challenger } })).points, 18)
      } finally {
        await db.$executeRaw`SET SESSION sql_mode = ${mode}`
      }
    })
    const committedTransfers: string[][] = []
    const submitted = await Promise.all([1, 2, 3].map(async () => {
      const { result, participants } = await tx(async db => {
        const participants: string[][] = []
        const result = await advanceShunExclusiveChallenge(
          db, challengeId, new Date(started.getTime() + 1), { viewerId: challengeTarget, choice: 'SPLIT', round: 1 },
          async () => { throw new Error('Unexpected extra refund') }, undefined,
          (actorId, targetId) => participants.push([actorId, targetId]),
        )
        return { result, participants }
      })
      committedTransfers.push(...participants)
      return result
    }))
    assert.deepEqual(committedTransfers, [[challenger, challengeTarget]])
    assert.equal((await getShunTransferBadgeMetrics(prisma, [challenger], 'SHUN_STOLEN_TOTAL')).get(challenger), 7)
    assert.equal((await getShunTransferBadgeMetrics(prisma, [challengeTarget], 'SHUN_VICTIM_TOTAL')).get(challengeTarget), 7)
    assert.ok(submitted.every(row => row.status === 'SETTLED' && row.ownDelta === -7 && row.peerChoice === 'KEEP'))
    assert.equal(await spendable(challenger), 32)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: challenger } })).shunEscrowHeadroom, 0)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: challengeTarget } })).shunEscrowHeadroom, 0)
    assert.equal(await spendable(challengeTarget), 13)
    const feeLogs = await prisma.pointLog.findMany({ where: { businessKey: { startsWith: 'shun-challenge:' + challengeId } } })
    assert.deepEqual(feeLogs.map(row => row.points).sort((a, b) => a - b), [-7, 7])
    assert.ok(feeLogs.every(row => row.after - row.before === row.points))
    const movements = await prisma.shunEscrowMovement.findMany({ where: { challengeId, userId: challengeTarget }, orderBy: { createdAt: 'asc' } })
    assert.deepEqual(movements.map(m => [m.kind, m.availableBefore, m.availableAfter, m.heldBefore, m.heldAfter, m.netDelta]), [
      ['HOLD', 20, 13, 0, 7, 0], ['SETTLE', 13, 13, 7, 0, -7],
    ])
    assert.equal(await prisma.shunEscrowMovement.count({ where: { challengeId } }), 4)
    const letters = await prisma.notification.findMany({ where: { link: '/shun-master?challenge=' + challengeId },
      select: { key: true, recipientId: true, content: true } })
    assert.equal(letters.length, 2)
    assert.equal(letters.find(row => row.key?.includes(':INCOMING:'))?.recipientId, challengeTarget)
    assert.equal(letters.find(row => row.key?.includes(':RESULT:'))?.recipientId, challenger)
    assert.ok(letters.every(row => !/独吞|平分|KEEP|SPLIT/.test(row.content ?? '')))
    assert.equal(await prisma.shunMasterSettings.count(), 0)
    await prisma.shunMasterSettings.create({ data: { id: 1, config: { ...defaultShunConfig, enabled: true, openHoursEnabled: false } } })
    settingsCreated = true
    await prisma.profile.createMany({ data: [challenger, challengeTarget].map(id => ({ userId: id, displayName: 'QA fixture' })) })
    const guess = { kind: 'GUESS_AFFECTION' as const, choice: 'ROCK', requestKey: randomUUID() }
    const nextDay = new Date('2026-12-11T10:00:00.000Z')
    await assert.rejects(shunStartExclusive(challenger, guess, () => nextDay), { code: 'FRIEND_UNAVAILABLE' })
    await prisma.friendFollow.createMany({ data: [
      { followerId: challenger, followedId: challengeTarget }, { followerId: challengeTarget, followedId: challenger },
    ] })
    const startedGuess = await shunStartExclusive(challenger, guess, () => nextDay)
    const replay = await shunStartExclusive(challenger, guess, () => nextDay)
    assert.equal(replay.id, startedGuess.id)
    assert.equal((await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: startedGuess.id } })).targetId, challengeTarget)
    const inbox = await shunIncomingWebPage(challengeTarget, 'uninvestigated', 1)
    const card = inbox.incomingChallenges.find(row => row.id === startedGuess.id)
    assert.equal(card?.status, 'WAITING')
    assert.equal(card?.answered, false)
    assert.deepEqual(inbox.counts, { uninvestigated: 1, investigated: 1 })
    assert.deepEqual(inbox.incomingChallenges.map(row=>row.id),[startedGuess.id])
    const completedTrust=await shunIncomingWebPage(challengeTarget,'investigated',1)
    assert.deepEqual(completedTrust.incomingChallenges.map(row=>[row.id,row.status]),[[challengeId,'SETTLED']])
    assert.equal(completedTrust.incomingChallenges[0].opponentNickname,await nickname(challenger))
    const sent = await shunOutgoingWebDay(challenger, '2026-12-11', undefined, nextDay)
    assert.ok(sent?.outgoingChallenges.some(row => row.id === startedGuess.id && row.answered))
    assert.equal(sent?.outgoingChallenges.some(row => Object.hasOwn(row, 'actorChoice')), false)
    assert.equal(Object.hasOwn(card!, 'targetChoice'), false)
    assert.equal((await shunIncomingWebPage(outsider, 'uninvestigated', 1)).incomingChallenges.some(row => row.id === startedGuess.id), false)
    assert.equal(await spendable(challenger), 28)
    assert.equal(await spendable(challengeTarget), 6)
    await assert.rejects(shunStartExclusive(challenger, { ...guess, requestKey: randomUUID() }, () => nextDay),
      { code: 'FRIEND_UNAVAILABLE' })
    await runExclusiveDeadlineSweep(new Date(startedGuess.expiresAt.getTime() - 1))
    assert.equal((await tx(db => getShunExclusiveChallenge(db, challenger, startedGuess.id))).status, 'WAITING')
    process.env.SHUN_EXCLUSIVE_ENTRY_PAUSED = 'true'
    const guessDeadline = startedGuess.expiresAt.getTime()
    assert.equal(guessDeadline - nextDay.getTime(), 12 * 60 * 60 * 1000)
    const late = await tx(db => advanceShunExclusiveChallenge(db, startedGuess.id, startedGuess.expiresAt,
      { viewerId: challengeTarget, choice: 'SCISSORS', round: 1, receivedAt: startedGuess.expiresAt },
      async () => { throw new Error('Unexpected refund before worker settlement') }))
    assert.equal(late.status, 'WAITING', 'a late choice neither settles nor wins the worker race')
    assert.equal(late.viewerChoice, null)
    await runExclusiveDeadlineSweep(new Date(guessDeadline + 4999))
    assert.equal((await tx(db => getShunExclusiveChallenge(db, challenger, startedGuess.id))).status, 'WAITING', 'grace is for in-flight eligible replies, not early settlement')
    await runExclusiveDeadlineSweep(new Date(guessDeadline + 5000))
    await runExclusiveDeadlineSweep(new Date(guessDeadline + 5000))
    const timeout = await tx(db => getShunExclusiveChallenge(db, challenger, startedGuess.id))
    assert.equal(timeout.status, 'TIMED_OUT')
    const afterTimeout=await shunIncomingWebPage(challengeTarget,'uninvestigated',1)
    assert.deepEqual(afterTimeout.incomingChallenges,[])
    assert.deepEqual(afterTimeout.counts,{uninvestigated:0,investigated:2})
    assert.deepEqual((await shunIncomingWebPage(challengeTarget,'investigated',1)).incomingChallenges.map(row=>[row.id,row.status]),[[startedGuess.id,'TIMED_OUT'],[challengeId,'SETTLED']])
    assert.equal(timeout.ownDelta, 14)
    assert.equal(timeout.peerChoice, null)
    assert.equal(timeout.opponentNickname, await nickname(challengeTarget))
    assert.equal((await tx(db => getShunExclusiveChallenge(db, challengeTarget, startedGuess.id))).opponentNickname, await nickname(challenger))
    assert.equal((await tx(db => getShunExclusiveChallenge(db, challenger, challengeId))).opponentNickname, await nickname(challengeTarget))
    assert.equal((await tx(db => getShunExclusiveChallenge(db, challengeTarget, challengeId))).opponentNickname, await nickname(challenger))
    assert.equal(await prisma.notification.count({ where: { link: '/shun-master?challenge=' + startedGuess.id } }), 3)
    assert.equal(await spendable(challenger), 46)
    assert.equal(await spendable(challengeTarget), 6)
    assert.equal(await prisma.shunMasterRound.count(), 0, 'exclusive outcomes must not generate capture candidates')
    await prisma.shunItemInventory.upsert({
      where: { userId_code: { userId: challengeTarget, code: 'SORRY_THANK_YOU' } },
      create: { userId: challengeTarget, code: 'SORRY_THANK_YOU', available: 2 },
      update: { available: 2 },
    })
    await prisma.user.update({ where: { id: challenger }, data: { points: 1 } })
    const defenseAt = new Date('2026-12-12T10:00:00.000Z')
    const attemptKey = randomUUID()
    const defended = await Promise.all([1, 2, 3].map(() => shunAttempt(challenger, attemptKey, () => defenseAt, { items: [] })))
    assert.ok(defended.every(row => 'outcome' in row && row.outcome === 'DEFENDED' && row.reflected === 1))
    assert.equal(await prisma.shunDefenseReceipt.count({ where: { actorId: challenger, requestId: attemptKey } }), 1)
    const defenseStock = await prisma.shunItemInventory.findUniqueOrThrow({
      where: { userId_code: { userId: challengeTarget, code: 'SORRY_THANK_YOU' } },
    })
    assert.equal(defenseStock.available, 1)
    assert.equal(await spendable(challenger), 0)
    assert.equal(await spendable(challengeTarget), 7)
    assert.equal(await prisma.shunMasterRound.count(), 0)
    assert.equal(await prisma.notification.count({ where: { recipientId: challengeTarget, link: '/shun-master?defense=' + defended[0].id } }), 1)
    const targetLetter = await readShunDefenseLetter(challengeTarget, defended[0].id)
    assert.ok(targetLetter)
    assert.equal(targetLetter.seat, 'target')
    assert.equal(targetLetter.reflected, 1)
    assert.equal(targetLetter.opponentNickname, await nickname(challenger))
    assert.equal((await readShunDefenseLetter(challenger, defended[0].id))?.opponentNickname, await nickname(challengeTarget))
    assert.equal((await readShunDefenseLetter(challenger, defended[0].id))?.seat, 'actor')
    assert.deepEqual(Object.keys(targetLetter).sort(), ['createdAt', 'id', 'opponentNickname', 'reflected', 'seat'])
    assert.equal(await readShunDefenseLetter(outsider, defended[0].id), null)
    const letterPage = await listShunDefenseLetters(challenger)
    assert.ok(letterPage)
    assert.deepEqual(letterPage.letters.map(({ id, reflected }) => [id, reflected]), [[defended[0].id, 1]])
    assert.deepEqual(Object.keys(letterPage.letters[0]).sort(), ['createdAt', 'id', 'opponentNickname', 'reflected'])
    assert.equal(await listShunDefenseLetters(outsider, defended[0].id), null)
    assert.equal(await listShunDefenseLetters(challengeTarget, defended[0].id), null)
    assert.deepEqual((await listShunDefenseLetters(outsider))?.letters, [])
    assert.equal(await prisma.notification.count({ where: { recipientId: challenger, key: { startsWith: 'shun:' + defended[0].id } } }), 0)
    const active = await readShunPackSettings()
    await assert.rejects(saveShunPackSettings(outsider, { ...active.settings, randomCount: 0 }, active.revision),
      isPurchaseError('INVALID_REQUEST'))
    const writes = await Promise.allSettled([80, 81].map(price =>
      saveShunPackSettings(outsider, { ...active.settings, price }, active.revision)))
    assert.equal(writes.filter(row => row.status === 'fulfilled').length, 1)
    assert.equal(writes.filter(row => row.status === 'rejected' && isPurchaseError('OFFER_CHANGED')(row.reason)).length, 1)
    assert.equal(await prisma.userOperationLog.count({ where: { operatorUserId: outsider, action: 'PACK_CONFIG_UPDATE' } }), 1)
    const { uid } = await prisma.user.findUniqueOrThrow({ where: { id: challenger }, select: { uid: true } })
    const audit = await inspectShunPackAccount(uid)
    assert.ok(audit?.receipts.some(row => row.price === 75))
    assert.ok(audit?.challenges.some(row => row.status === 'TIMED_OUT' && row.delta === 14))
    assert.ok(audit?.defenses.some(row => row.delta === -1))
    assert.ok(audit?.escrow.some(row => row.kind === 'HOLD' && row.challengeId === challengeId && row.stake === 7))
    assert.ok(audit?.escrow.some(row => row.kind === 'SETTLE' && row.challengeId === challengeId && row.netDelta === 7))
    const participantHistory = await listMyShunChallenges(challengeTarget)
    assert.deepEqual(participantHistory?.challenges.map(row => [row.status, row.seat, row.ownDelta]), [
      ['TIMED_OUT', 'target', -7], ['SETTLED', 'target', -7],
    ])
    assert.deepEqual(participantHistory?.challenges.map(row => row.opponentNickname), [await nickname(challenger), await nickname(challenger)])
    assert.ok(!audit?.challenges.some(row => 'actorChoice' in row || 'targetChoice' in row))
    assert.deepEqual(await tx(db => clearSettledShunAccountData(db, challengeTarget)), { challenges: 2, defenses: 1 })
    assert.equal(await prisma.shunEscrowMovement.count({ where: { challengeId } }), 4, 'account purge must not remove peer escrow audit evidence')
    assert.equal(await spendable(challenger), 0)
    // Two actual holds on one account, one simultaneous wallet spend (using
    // the ordinary wallet service) and independent zero-net settle/release.
    const multiActor = await createUser(100)
    const multiFirst = await createUser(30)
    const multiSecond = await createUser(30)
    await prisma.shunItemInventory.createMany({ data: [
      { userId: multiActor, code: 'TRUST', available: 1 },
      { userId: multiActor, code: 'GUESS_AFFECTION', available: 1 },
    ] })
    const trustMulti = { actorId: multiActor, targetId: multiFirst, kind: 'TRUST' as const, choice: 'KEEP', requestKey: randomUUID() }
    const guessMulti = { actorId: multiActor, targetId: multiSecond, kind: 'GUESS_AFFECTION' as const, choice: 'ROCK', requestKey: randomUUID() }
    const [trustHold, guessHold] = await Promise.all([
      tx(db => openShunExclusiveChallenge(db, trustMulti, started, admission)),
      tx(db => openShunExclusiveChallenge(db, guessMulti, started, admission)),
    ])
    const multiHoldRows = await prisma.shunEscrowMovement.findMany({ where: { userId: multiActor, kind: 'HOLD' } })
    assert.deepEqual(multiHoldRows.map(row => row.heldAfter).sort((a, b) => a - b), [multiHoldRows.find(row => row.heldBefore === 0)?.stake, 11])
    assert.ok(multiHoldRows.every(row => row.availableBefore + row.heldBefore === row.availableAfter + row.heldAfter))
    await tx(db => consumeRegistrationFee(db, {
      userId: multiActor, amount: 12, action: 'ADMIN_ADJUST', reason: 'QA independent spend', businessKey: 'qa-multi-hold:' + trustHold.id,
    }))
    assert.equal(await spendable(multiActor), 77)
    const wallet = await shunStatus(multiActor, true)
    assert.equal(wallet.balance, 77)
    assert.equal(wallet.heldBalance, 11)
    assert.equal(wallet.balance + wallet.heldBalance!, 88)
    const otherWallet = await shunStatus(multiFirst, true)
    assert.equal(otherWallet.balance, 23)
    assert.equal(otherWallet.heldBalance, 7)
    const chooseAt = new Date(started.getTime() + 1000)
    const forbiddenRefund = async () => { throw new Error('Unexpected extra refund') }
    await assert.rejects(tx(db => advanceShunExclusiveChallenge(db, trustHold.id, chooseAt,
      { viewerId: outsider, choice: 'KEEP', round: 1 }, forbiddenRefund)), { code: 'NOT_FOUND' })
    await Promise.all([1, 2].map(() => tx(db => advanceShunExclusiveChallenge(db, trustHold.id, chooseAt,
      { viewerId: multiFirst, choice: 'KEEP', round: 1 }, forbiddenRefund))))
    assert.equal(await spendable(multiActor), 84)
    const tie = await tx(db => advanceShunExclusiveChallenge(db, guessHold.id, chooseAt,
      { viewerId: multiSecond, choice: 'ROCK', round: 1 }, forbiddenRefund))
    assert.equal(tie.round, 2)
    await tx(db => advanceShunExclusiveChallenge(db, guessHold.id, chooseAt,
      { viewerId: multiSecond, choice: 'PAPER', round: 2 }, forbiddenRefund))
    await Promise.all([1, 2].map(() => tx(db => advanceShunExclusiveChallenge(db, guessHold.id, guessHold.expiresAt, null, forbiddenRefund))))
    assert.equal(await spendable(multiActor), 88)
    const released = await shunStatus(multiActor, true)
    assert.equal(released.balance, 88)
    assert.equal(released.heldBalance, 0)
    assert.equal(await spendable(multiFirst), 30)
    assert.equal(await spendable(multiSecond), 30)
    const phases = await prisma.shunEscrowMovement.findMany({ where: { userId: multiActor, kind: { not: 'HOLD' } } })
    assert.deepEqual(phases.map(row => [row.kind, row.availableBefore, row.availableAfter, row.heldBefore, row.heldAfter, row.netDelta])
      .sort((a, b) => Number(a[1]) - Number(b[1])), [['SETTLE', 77, 84, 11, 4, 0], ['RELEASE', 84, 88, 4, 0, 0]])
    assert.equal(await prisma.shunEscrowMovement.count({ where: { challengeId: { in: [trustHold.id, guessHold.id] } } }), 8)
    const cancellations = await listMyShunChallenges(multiActor)
    assert.ok(cancellations?.challenges.some(row => row.id === guessHold.id && row.status === 'CANCELLED' && row.attemptRefunded))
    const stamp = new Date('2026-12-19T00:00:00Z')
    await prisma.shunExclusiveChallenge.createMany({ data: Array.from({ length: 13 }, () => ({
      actorId: multiActor, targetId: multiSecond, requestKey: randomUUID(), kind: 'GUESS_AFFECTION' as const, status: 'CANCELLED' as const,
      day: '2026-12-19', initialChoice: 'ROCK', actorHold: 4, targetHold: 7,
      createdAt: stamp, expiresAt: stamp, retryAvailableAt: stamp, settledAt: stamp, attemptRefunded: true,
    })) })
    const page1 = await listMyShunChallenges(multiActor)
    assert.equal(page1?.challenges.length, 12)
    assert.ok(page1?.nextCursor)
    const page2 = await listMyShunChallenges(multiActor, page1.nextCursor)
    assert.equal(page2?.challenges.length, 3)
    assert.equal(page2?.nextCursor, null)
    assert.equal(new Set([...page1.challenges, ...(page2?.challenges ?? [])].map(row => row.id)).size, 15)
    assert.equal((await prisma.shunItemInventory.findUniqueOrThrow({ where: { userId_code: { userId: multiActor, code: 'GUESS_AFFECTION' } } })).available, 1)
    // The dark build must finish genuinely existing escrow after a process restart,
    // without treating production feature flags or a mismatched cert as permission.
    const releaseFixture = mkdtempSync(join(tmpdir(), 'shun-prod-servicing-'))
    try {
      const sha = 'b'.repeat(40)
      const successorSha = 'c'.repeat(40)
      const releases = join(releaseFixture, 'releases')
      const previous = join(releases, 'previous')
      const successor = join(releases, 'successor')
      const current = join(releaseFixture, 'current')
      const useRealSwitch = process.platform === 'linux'
      for (const [target, targetSha] of [[previous, sha], [successor, successorSha]]) {
        mkdirSync(join(target, 'scripts'), { recursive: true })
        writeFileSync(join(target, 'scripts', 'shun-pack-dark.version'), 'shun-pack-dark-v1\n')
        writeFileSync(join(target, '.deployed-sha'), targetSha + '\n')
      }
      const certificate = join(previous, '.shun-pack-servicing')
      const runReleaseGuard = (operation: string, args: string[]) =>
        execFileSync('bash', ['-euc', 'source scripts/deploy-safety.sh; "$@"', 'shun-pack-qa', operation, ...args], { stdio: 'pipe' })
      const switchTo = (target: string) => {
        runReleaseGuard('deploy_require_dark_pack_compatible_target', [target])
        runReleaseGuard('deploy_atomic_switch', [target, current, releases])
        assert.equal(realpathSync(current), realpathSync(target))
      }
      const openedAt = new Date('2026-12-14T08:00:00.000Z')
      const seed = async () => {
        const actor = await createUser(40)
        const target = await createUser(40)
        await prisma.shunItemInventory.create({ data: { userId: actor, code: 'TRUST', available: 1 } })
        const row = await tx(db => openShunExclusiveChallenge(db, {
          actorId: actor, targetId: target, kind: 'TRUST', choice: 'SPLIT', requestKey: randomUUID(),
        }, openedAt, admission))
        return { row, actor, target }
      }
      const chosen = await seed()
      const expiring = await seed()
      const denied = new URL(url)
      denied.username = 'shun-inaccessible-test-fixture'
      denied.password = 'synthetic-invalid-credentials'
      const runServicingChild = (mode: 'blocked' | 'choose' | 'expiry', fixture: typeof chosen, at: Date,
        directory = previous, runningSha = sha) =>
        execFileSync(process.execPath, ['--import', 'tsx', 'tests/fixtures/shun-prod-servicing-child.ts',
          directory, mode, fixture.row.id, fixture.actor, fixture.target, at.toISOString()], {
          timeout: 60_000, stdio: 'pipe', env: { ...process.env, NODE_ENV: 'production', DEPLOY_SHA: runningSha,
            SHUN_ITEMS_ENABLED: 'true', SHUN_ITEM_PACK_ENABLED: 'true',
            DATABASE_URL: mode === 'blocked' ? denied.toString() : url.toString() },
        })
      const accounts = [chosen.actor, chosen.target, expiring.actor, expiring.target]
      const chooseAt = new Date(chosen.row.expiresAt.getTime() - 1000)
      const expiringSweepAt = new Date(expiring.row.expiresAt.getTime() + 5000)
      runServicingChild('blocked', chosen, expiringSweepAt)
      writeFileSync(certificate, 'shun-pack-servicing-v1 ' + 'c'.repeat(40) + '\n')
      runServicingChild('blocked', chosen, expiringSweepAt)
      assert.equal(await prisma.shunExclusiveChallenge.count({ where: { actorId: { in: accounts }, status: 'WAITING' } }), 2)
      assert.deepEqual(await Promise.all(accounts.map(spendable)), [33, 33, 33, 33])
      assert.equal(await prisma.shunEscrowMovement.count({ where: { userId: { in: accounts }, kind: 'HOLD' } }), 4)
      if (useRealSwitch) {
        await import('node:fs/promises').then(fs => fs.unlink(certificate))
        runReleaseGuard('deploy_issue_dark_pack_servicing', [previous, sha])
        runReleaseGuard('deploy_issue_dark_pack_servicing', [successor, successorSha])
        switchTo(previous)
        switchTo(successor)
        runServicingChild('choose', chosen, chooseAt, current, successorSha)
        assert.equal(await spendable(expiring.target), 33)
        switchTo(previous)
        runServicingChild('expiry', expiring, expiringSweepAt, current, sha)
        runServicingChild('expiry', expiring, expiringSweepAt, current, sha)
      } else {
        writeFileSync(certificate, 'shun-pack-servicing-v1 ' + sha + '\n')
        runServicingChild('choose', chosen, chooseAt)
        runServicingChild('expiry', expiring, expiringSweepAt)
        runServicingChild('expiry', expiring, expiringSweepAt)
      }
      assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: { in: accounts } } }), 0)
      assert.equal(await prisma.shunExclusiveChallenge.count({ where: { actorId: { in: accounts } } }), 2)
      assert.deepEqual(await Promise.all(accounts.map(spendable)), [47, 47, 47, 33])
      assert.equal(await prisma.user.count({ where: { id: { in: accounts }, shunEscrowHeadroom: 0 } }), 4)
      assert.equal((await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: chosen.row.id } })).status, 'SETTLED')
      assert.equal((await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: expiring.row.id } })).status, 'TIMED_OUT')
      for (const userId of accounts) {
        const movements = await prisma.shunEscrowMovement.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
        const delta = userId === expiring.target ? -7 : 7
        assert.deepEqual(movements.map(m => [m.kind, m.availableBefore, m.availableAfter, m.heldBefore, m.heldAfter, m.netDelta]), [
          ['HOLD', 40, 33, 0, 7, 0], ['SETTLE', 33, 40 + delta, 7, 0, delta],
        ])
      }
    } finally {
      rmSync(releaseFixture, { recursive: true, force: true })
    }

    // Special item admissions keep independent pair usage, while all
    // potential or actual receiver losses share one seven-slot ceiling.
    const quotaActor = await createUser(100)
    const quotaTarget = await createUser(100)
    // Each settled round must have a distinct actor for the same day and receiver.
    const fixturePastActors: string[] = []
    for (let i = 0; i < 13; i += 1) fixturePastActors.push(await createUser(100))
    await prisma.profile.createMany({ data: [quotaActor, quotaTarget].map(userId => ({ userId, displayName: 'Quota QA' })) })
    await prisma.friendFollow.createMany({ data: [
      { followerId: quotaActor, followedId: quotaTarget },
      { followerId: quotaTarget, followedId: quotaActor },
    ] })
    await prisma.shunItemInventory.createMany({ data: [
      { userId: quotaActor, code: 'TRUST', available: 2 },
      { userId: quotaActor, code: 'GUESS_AFFECTION', available: 2 },
    ] })
    const quotaDay = '2026-12-14'
    const quotaNow = new Date(quotaDay + 'T10:00:00+08:00')
    const trustOption = { kind: 'TRUST' as const, choice: 'SPLIT', requestKey: randomUUID() }
    const guessOption = { kind: 'GUESS_AFFECTION' as const, choice: 'ROCK', requestKey: randomUUID() }
    delete process.env.SHUN_EXCLUSIVE_ENTRY_PAUSED
    const seeded = await Promise.all(Array.from({ length: 12 }, (_, i) => prisma.shunMasterRound.create({
      data: { actorId: fixturePastActors[i], victimId: i < 5 ? quotaTarget : quotaActor, requestId: randomUUID(), day: quotaDay, rolled: 1, amount: 1,
        createdAt: quotaNow, goldenUntil: quotaNow, candidates: [] },
      select: { id: true },
    })))
    try {
      const triggered = await Promise.all([
        shunStartExclusive(quotaActor, trustOption, () => quotaNow),
        shunStartExclusive(quotaActor, guessOption, () => quotaNow),
      ])
      assert.ok(triggered.every(entry => entry.status === 'WAITING'))
      await assert.rejects(shunStartExclusive(quotaActor, { ...trustOption, requestKey: randomUUID() }, () => quotaNow),
        { code: 'FRIEND_UNAVAILABLE' })
      const quotaOther = await createUser(100)
      await prisma.profile.create({ data: { userId: quotaOther, displayName:'Second quota actor' } })
      await prisma.friendFollow.createMany({ data: [
        { followerId: quotaOther, followedId: quotaTarget }, { followerId: quotaTarget, followedId: quotaOther },
      ] })
      await prisma.shunItemInventory.createMany({ data: [
        { userId: quotaOther, code: 'TRUST', available: 1 },
        { userId: quotaOther, code: 'GUESS_AFFECTION', available: 1 },
      ] })
      const requested = { ...trustOption, requestKey: randomUUID() }
      await assert.rejects(shunStartExclusive(quotaOther, requested, () => quotaNow), { code: 'FRIEND_UNAVAILABLE' })
      assert.equal(await spendable(quotaOther), 100)
      await shunAdvanceExclusive(triggered[0].id, { viewerId: quotaTarget, choice: 'SPLIT', round: 1 }, () => new Date(quotaNow.getTime()+1))
      const accepted = await shunStartExclusive(quotaOther, requested, () => new Date(quotaNow.getTime()+2))
      assert.equal(accepted.status, 'WAITING')
      assert.equal((await shunStartExclusive(quotaOther, requested, () => new Date(quotaNow.getTime()+3))).id, accepted.id)
      await shunAdvanceExclusive(accepted.id, { viewerId: quotaTarget, choice: 'SPLIT', round: 1 }, () => new Date(quotaNow.getTime()+4))
      await shunAdvanceExclusive(triggered[1].id, { viewerId: quotaTarget, choice: 'SCISSORS', round: 1 }, () => new Date(quotaNow.getTime()+5))

      const incoming = async (userId: string) => {
        const narrow = await readShunDailyReceiveQuota(prisma, quotaDay, [userId], {exclusive:true,reservations:false})
        const broad = await readShunDailyReceiveQuota(prisma, quotaDay, [userId], {exclusive:true,reservations:false,wholeDay:true})
        assert.deepEqual(broad,narrow,'day-wide settled counts must equal the locked scoped query')
        const reserved = await readShunDailyReceiveQuota(prisma, quotaDay, [userId], {exclusive:true})
        const broadReserved = await readShunDailyReceiveQuota(prisma, quotaDay, [userId], {exclusive:true,wholeDay:true})
        assert.deepEqual(broadReserved,reserved,'waiting seats and actual counts must remain identical')
        return narrow.actual.get(userId) ?? 0
      }
      assert.equal(await incoming(quotaActor), 7, 'at-cap initiator may challenge without incoming count')
      assert.equal(await incoming(quotaTarget), 6, 'target loss alone used one incoming slot')
      const loss = await shunStartExclusive(quotaOther, { ...guessOption, choice: 'SCISSORS', requestKey: randomUUID() }, () => new Date(quotaNow.getTime()+6))
      const tied = await shunAdvanceExclusive(loss.id, {viewerId:quotaTarget,choice:'SCISSORS',round:1}, () => new Date(quotaNow.getTime()+7))
      assert.equal(tied.status, 'WAITING')
      assert.equal(tied.round, 2)
      assert.equal(await incoming(quotaOther), 0, 'tie does not charge initiator an incoming slot')
      assert.equal(await incoming(quotaTarget), 6, 'tie has no settled incoming loss')
      await shunAdvanceExclusive(loss.id, {viewerId:quotaOther,choice:'SCISSORS',round:2}, () => new Date(quotaNow.getTime()+8))
      const lossResult = await shunAdvanceExclusive(loss.id, {viewerId:quotaTarget,choice:'ROCK',round:2}, () => new Date(quotaNow.getTime()+9))
      assert.equal(lossResult.status, 'SETTLED')
      assert.equal(await incoming(quotaOther), 0, 'initiator loss does not use an incoming slot')
      assert.equal(await incoming(quotaTarget), 6, 'target win does not use a settled incoming slot')
      const lateActor = await createUser(100)
      await prisma.profile.create({ data: { userId: lateActor, displayName:'Late quota actor' } })
      await prisma.friendFollow.createMany({ data: [
        { followerId: lateActor, followedId: quotaTarget }, { followerId: quotaTarget, followedId: lateActor },
      ] })
      await prisma.shunItemInventory.create({ data: { userId: lateActor, code: 'GUESS_AFFECTION', available: 1 } })
      const againstLateQuota = await shunStartExclusive(lateActor, { ...guessOption, requestKey: randomUUID() }, () => new Date(quotaNow.getTime()+10))
      // Simulate a legacy writer that ignored the target reservation.
      seeded.push(await prisma.shunMasterRound.create({ data: {
        actorId: fixturePastActors[12], victimId: quotaTarget, requestId: randomUUID(), day: quotaDay,
        rolled: 1, amount: 1, createdAt: quotaNow, goldenUntil: quotaNow, candidates: [],
      }, select: { id: true } }))
      const chooseAtCap = () => shunAdvanceExclusive(againstLateQuota.id, {viewerId:quotaTarget,choice:'SCISSORS',round:1}, () => new Date(quotaNow.getTime()+11))
      const [cancelA, cancelB] = await Promise.all([chooseAtCap(),chooseAtCap()])
      assert.equal(cancelA.status, 'CANCELLED')
      assert.equal(cancelB.status, 'CANCELLED')
      assert.ok((await shunIncomingWebPage(quotaTarget,'investigated',1)).incomingChallenges.some(row=>row.id===againstLateQuota.id&&row.status==='CANCELLED'))
      assert.ok(!(await shunIncomingWebPage(quotaTarget,'uninvestigated',1)).incomingChallenges.some(row=>row.id===againstLateQuota.id))
      assert.equal(await incoming(quotaTarget), 7)
      assert.equal(await spendable(lateActor), 100)
      assert.equal((await prisma.shunItemInventory.findUniqueOrThrow({where:{userId_code:{userId:lateActor,code:'GUESS_AFFECTION'}}})).available,1)
      assert.equal((await prisma.shunExclusiveChallenge.findUniqueOrThrow({where:{id:againstLateQuota.id}})).attemptRefunded,true)
      assert.equal(await prisma.pointLog.count({where:{businessKey:{startsWith:'shun-challenge:'+againstLateQuota.id+':'}}}),0)
      await assert.rejects(shunStartExclusive(lateActor, { ...guessOption, requestKey: randomUUID() }, () => new Date(quotaNow.getTime()+12)), { code: 'FRIEND_UNAVAILABLE' })
    } finally {
      await prisma.shunMasterRound.deleteMany({where:{id:{in:seeded.map(row=>row.id)}}})
      process.env.SHUN_EXCLUSIVE_ENTRY_PAUSED = 'true'
    }

    // A row with a missing reserve cannot be settled. It must be persisted
    // on backoff rather than fail every tick or block healthy due challenges.
    const badActor = await createUser(40)
    const badTarget = await createUser(40)
    const poisonAt = new Date('2026-12-15T16:00:00.000Z')
    const poison = await prisma.shunExclusiveChallenge.create({ data: {
      actorId: badActor, targetId: badTarget, requestKey: randomUUID(), kind: 'TRUST', status: 'WAITING',
      day: '2026-12-15', initialChoice: 'SPLIT', actorChoice: 'SPLIT', actorHold: 7, targetHold: 7,
      createdAt: new Date(poisonAt.getTime() - 12 * 60 * 60 * 1000), expiresAt: poisonAt, retryAvailableAt: poisonAt,
    } })
    const healthyActor = await createUser(40)
    const healthyTarget = await createUser(40)
    await prisma.shunItemInventory.create({ data: { userId: healthyActor, code: 'TRUST', available: 1 } })
    const healthy = await tx(db => openShunExclusiveChallenge(db, {
      actorId: healthyActor, targetId: healthyTarget, kind: 'TRUST', choice: 'SPLIT', requestKey: randomUUID(),
    }, new Date(poisonAt.getTime() - 60_000), admission))
    assert.equal(healthy.expiresAt.toISOString(), '2026-12-16T03:59:00.000Z')
    await prisma.shunExclusiveChallenge.update({ where: { id: healthy.id }, data: {
      expiresAt: poisonAt, retryAvailableAt: poisonAt,
    } })
    await runExclusiveDeadlineSweep(poisonAt)
    const extended = await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: healthy.id } })
    assert.equal(extended.status, 'WAITING', 'an old 23:59 start must not lose the response window at midnight')
    assert.equal(extended.expiresAt.getTime(), healthy.expiresAt.getTime())
    const checkAt = new Date(healthy.expiresAt.getTime() + 5_000)
    await Promise.all([runExclusiveDeadlineSweep(checkAt), runExclusiveDeadlineSweep(checkAt)])
    const retry = await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: poison.id } })
    assert.equal(retry.status, 'WAITING')
    assert.equal(retry.retryAttempts, 1)
    assert.equal(retry.retryAvailableAt.getTime(), checkAt.getTime() + 60_000)
    assert.equal((await tx(db => getShunExclusiveChallenge(db, healthyActor, healthy.id))).status, 'TIMED_OUT')
    assert.equal(await spendable(healthyActor), 47)
    assert.equal(await spendable(healthyTarget), 33)
    const targetQuota = async (day: string) => (await readShunDailyReceiveQuota(prisma, day, [healthyTarget], {
      exclusive: true, reservations: false,
    })).actual.get(healthyTarget) ?? 0
    assert.equal(await targetQuota('2026-12-15'), 1, 'cross-midnight timeout belongs to the original admission day')
    assert.equal(await targetQuota('2026-12-16'), 0)
    assert.equal(await prisma.pointLog.count({ where: { businessKey: { startsWith: 'shun-challenge:' + healthy.id + ':' } } }), 2)
    assert.equal(await spendable(badActor), 40)
    assert.equal(await spendable(badTarget), 40)
    await runExclusiveDeadlineSweep(new Date(retry.retryAvailableAt.getTime() - 1))
    assert.equal((await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: poison.id } })).retryAttempts, 1)
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/fixtures/shun-deadline-sweep-child.ts', retry.retryAvailableAt.toISOString()], { timeout: 60_000, stdio: 'pipe' })
    const retried = await prisma.shunExclusiveChallenge.findUniqueOrThrow({ where: { id: poison.id } })
    assert.equal(retried.retryAttempts, 2)
    assert.equal(retried.retryAvailableAt.getTime(), retry.retryAvailableAt.getTime() + 120_000)
    assert.equal(await prisma.shunEscrowMovement.count({ where: { challengeId: healthy.id } }), 4)
    // Mixed read-only pages: synthetic rows are inserted after all business tests
    // and removed before teardown. No challenge or account balance is settled here.
    const inboxTarget=await createUser(100), inboxActor=await createUser(100)
    const terminal=['SETTLED','TIMED_OUT','CANCELLED'] as const
    const kinds=['GUESS_AFFECTION','TRUST'] as const
    const date=new Date('2026-12-16T05:00:00.000Z')
    const challenges=Array.from({length:25},(_,i)=>({
      id: 'qa-inbox-'+randomUUID(),actorId:inboxActor,targetId:inboxTarget,requestKey:randomUUID(),kind:kinds[i%2],
      status:i<12?'WAITING' as const:terminal[(i-12)%3],day:'2026-12-16',initialChoice:i%2?'KEEP':'ROCK',
      actorHold:0,targetHold:0,createdAt:new Date(date.getTime()+i),expiresAt:new Date(date.getTime()+3600000),
      retryAvailableAt:new Date(date.getTime()+3600000),
    })) satisfies Prisma.ShunExclusiveChallengeCreateManyInput[]
    const rounds=Array.from({length:6},(_,i)=>({id:'qa-inbox-'+randomUUID(),actorId:inboxActor,victimId:inboxTarget,
      requestId:randomUUID(),day: new Date(date.getTime()+i*86400000).toISOString().slice(0,10),rolled:1,amount:1,
      createdAt:new Date(date.getTime()+i*86400000),goldenUntil:new Date(date.getTime()+i*86400000),
      candidates:[],result:i<3?null:'FAILED' as const})) satisfies Prisma.ShunMasterRoundCreateManyInput[]
    assert.equal(new Set(rounds.map(r=>JSON.stringify([r.actorId,r.day,r.victimId]))).size, rounds.length)
    assert.equal(await prisma.shunMasterRound.count({where:{actorId:inboxActor,victimId:inboxTarget}}),0)
    await prisma.shunExclusiveChallenge.createMany({data:challenges})
    await prisma.shunMasterRound.createMany({data:rounds})
    try {
      const before=await prisma.shunExclusiveChallenge.findMany({where:{targetId:inboxTarget},orderBy:{id:'asc'}})
      const pointsBefore=await prisma.pointLog.count({where:{userId:{in:[inboxTarget,inboxActor]}}})
      for(const filter of ['uninvestigated','investigated'] as const){
        const expected=challenges.filter(c=>filter==='uninvestigated'?c.status==='WAITING':c.status!=='WAITING').sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime())
        const first=await shunIncomingWebPage(inboxTarget,filter,1)
        const second=await shunIncomingWebPage(inboxTarget,filter,2)
        assert.deepEqual(first.counts,{uninvestigated:15,investigated:16})
        assert.equal(first.maxPage,2);assert.equal(first.total,expected.length+3)
        assert.equal(first.incomingChallenges.length+first.records.length,10)
        assert.equal(second.incomingChallenges.length+second.records.length,expected.length+3-10)
        assert.deepEqual([...first.incomingChallenges,...second.incomingChallenges].map(c=>c.id),expected.map(c=>c.id))
        assert.deepEqual(new Set([...first.records,...second.records].map(r=>r.id)),new Set(rounds.filter(r=>filter==='uninvestigated'?r.result===null:r.result!==null).map(r=>r.id)))
        assert.equal((await shunIncomingWebPage(inboxTarget,filter,99)).page,2)
        assert.equal((await shunIncomingWebPage(outsider,filter,1)).incomingChallenges.some(c=>expected.some(e=>e.id===c.id)),false)
        assert.equal((await shunIncomingWebPage(inboxActor,filter,1)).incomingChallenges.length,0)
        assert.ok([...first.incomingChallenges,...second.incomingChallenges].every(c=>!Object.hasOwn(c,'actorId')&&!Object.hasOwn(c,'targetChoice')))
      }
      assert.deepEqual(await prisma.shunExclusiveChallenge.findMany({where:{targetId:inboxTarget},orderBy:{id:'asc'}}),before)
      assert.equal(await prisma.pointLog.count({where:{userId:{in:[inboxTarget,inboxActor]}}}),pointsBefore)
      assert.equal(await spendable(inboxTarget),100)
      assert.equal(await spendable(inboxActor),100)
    } finally {
      await prisma.shunMasterRound.deleteMany({where:{id:{in:rounds.map(r=>r.id)}}})
      await prisma.shunExclusiveChallenge.deleteMany({where:{id:{in:challenges.map(c=>c.id)}}})
    }
  } finally {
    if (users.length) {
      await prisma.shunEscrowMovement.deleteMany({ where: { userId: { in: users } } })
      await prisma.userOperationLog.deleteMany({ where: { userId: { in: users }, action: 'PACK_CONFIG_UPDATE' } })
      await prisma.shunDefenseReceipt.deleteMany({ where: { actorId: { in: users } } })
      await prisma.shunExclusiveChallenge.deleteMany({ where: { actorId: { in: users } } })
      await prisma.shunItemEntry.deleteMany({ where: { userId: { in: users } } })
      await prisma.shunItemInventory.deleteMany({ where: { userId: { in: users } } })
      await prisma.user.deleteMany({ where: { id: { in: users } } })
    }
    if (version !== undefined) await prisma.shunItemConfigVersion.delete({ where: { version } })
    await prisma.siteSetting.deleteMany({ where: { key: settingKey } })
    if (settingsCreated) await prisma.shunMasterSettings.delete({ where: { id: 1 } })
    for (const [index, name] of flags.entries()) {
      if (previous[index] === undefined) delete process.env[name]
      else process.env[name] = previous[index]
    }
    await prisma.$disconnect()
  }
})
