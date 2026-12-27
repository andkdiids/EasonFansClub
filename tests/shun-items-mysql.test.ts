import { auditShunRevengeDay } from '../lib/shun-revenge-audit'
import { createV3Friendship, createManyV3Friendships, deleteV3Friendship } from './fixtures/relation-v3'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { prisma } from '../lib/prisma'
import { consumeRegistrationFee } from '../lib/registration-fee'
import { defaultShunItemDefinitions, defaultShunItemRules } from '../lib/shun-item-config'
import { lockShunItemUsers, postShunItemMovement, reconcileShunItemInventory } from '../lib/shun-item-inventory'
import { sendShunItemGift, setShunEnabled, shunStatus, shunRecords, shunTransaction, updateShunConfig, applyShunExtraAttempt, shunAttempt, shunCapture, shunSendNotification, shunItemBox, setShunItemPending, retryShunCapture, settleShunRevenge, shunTargetFriends } from '../lib/shun-master'
import { defaultShunConfig, shunDay } from '../lib/shun-master-rules'
import { runShunItemRewardSweep } from '../lib/shun-item-rewards'
import { getTodayTasksForDate } from '../lib/growth-tasks/registry'
import { getForumDailyRewardPolicy } from '../lib/forum-daily-reward-policy'
import { getShanghaiWeekKey } from '../lib/community-rewards'
import { SHUN_ATTACK_CODES } from '../lib/shun-combo'
import { readShunOrdinaryDayQuota } from '../lib/shun-daily-receive-limit'

test('V4.2 isolated MySQL inventory, retry idempotency and randomized friend gift caps', {
  skip: process.env.SHUN_ITEMS_MYSQL_QA !== '1',
  timeout: 180_000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.ok(['/ecfc_shun_items_fixture_qa', '/ecfc_shun_bootstrap_qa'].includes(url.pathname))
  const fixtureSchema = url.pathname.slice(1)
  const mysql = process.env.SHUN_ITEMS_MYSQL_CLIENT
  assert.ok(mysql, 'The isolated MySQL client is required for trigger-based failure injection')
  const fixtureDdl = (input: string) => execFileSync(mysql, [
    '--no-defaults', '--host=127.0.0.1', '--protocol=TCP', '--port=' + url.port,
    '--user=' + decodeURIComponent(url.username), fixtureSchema,
  ], { input, env: { ...process.env, MYSQL_PWD: decodeURIComponent(url.password) } })
  async function withNotificationFailure(recipientId: string, operation: () => Promise<unknown>) {
    assert.match(recipientId, /^[a-z0-9]+$/)
    const trigger = 'shun_qa_notify_' + randomUUID().replaceAll('-', '')
    fixtureDdl(`CREATE TRIGGER ${trigger} BEFORE INSERT ON Notification FOR EACH ROW SET NEW.id = IF(NEW.recipientId = '${recipientId}', NULL, NEW.id)`)
    try {
      await operation()
    } finally {
      fixtureDdl(`DROP TRIGGER ${trigger}`)
    }
  }
  const rejectNotificationFor = (recipientId: string, operation: () => Promise<unknown>) =>
    withNotificationFailure(recipientId, () => assert.rejects(operation, { code: 'P2011' }))
  async function seedCompletedDay(userId: string, completedAt: Date, key: string, openingBalance: number, hasCheckIn = false) {
    const dateKey = shunDay(completedAt)
    const policy = getForumDailyRewardPolicy(dateKey)
    await prisma.growthTaskCompletion.createMany({ data: getTodayTasksForDate(dateKey)
      .filter(({ code }) => !hasCheckIn || code !== 'DAILY_CHECKIN')
      .flatMap((task) => Array.from({ length: task.dailyCap ?? task.completionThreshold ?? 1 }, (_, index) => ({
        userId, taskCode: task.code, periodKey: dateKey, completedAt, createdAt: completedAt,
        sourceEventId: task.code === 'POST_LIKE_ACTIVE'
          ? `post:${key}-post-${index}:date:${dateKey}`
          : `${key}:${task.code}:${index}`,
      }))) })
    await prisma.pointLog.createMany({ data: Array.from({ length: policy.commentCap }, (_, index) => ({
      userId, action: 'COMMENT_POST' as const, points: policy.commentReward,
      before: openingBalance + index * policy.commentReward,
      after: openingBalance + (index + 1) * policy.commentReward,
      dateKey, createdAt: completedAt, businessKey: `shun-qa-comment:${userId}:${key}:${index}`,
    })) })
    const commentBalance = openingBalance + policy.commentCap * policy.commentReward
    // Pre-cutover completion rows count on their own. The upgraded rule counts only credited likes.
    if (policy.upgraded) await prisma.pointLog.createMany({ data: Array.from({ length: policy.likeCap }, (_, index) => ({
      userId, action: 'GROWTH_REWARD' as const, growthTaskCode: 'POST_LIKE_ACTIVE',
      sourceEventId: `post:${key}-post-${index}:date:${dateKey}`, points: policy.likeReward,
      before: commentBalance + index * policy.likeReward, after: commentBalance + (index + 1) * policy.likeReward,
      dateKey, createdAt: completedAt, businessKey: `shun-qa-like:${userId}:${key}:${index}`,
    })) })
    return commentBalance + (policy.upgraded ? policy.likeCap * policy.likeReward : 0)
  }
  const previousUsers = await prisma.user.findMany({ where: { points: { gt: 0 } }, select: { id: true } })
  const previous = process.env.SHUN_ITEMS_ENABLED
  process.env.SHUN_ITEMS_ENABLED = 'true'
  const now = new Date()
  const day = shunDay(now)
  const fixture = async (points = 0) => {
    const name = 'shun-item-' + randomUUID()
    return prisma.user.create({ data: {
      username: name, usernameNormalized: name, nickname: name, passwordHash: 'fixture', points,
      Profile: { create: { displayName: name } },
    } })
  }
  try {
    const [sender, receiver, blocked, unrelated] = await Promise.all([fixture(10), fixture(), fixture(), fixture()])
    if (previousUsers.length) await prisma.block.createMany({
      data: previousUsers.map(({ id }) => ({ blockerId: sender.id, blockedId: id })),
    })
    const config = await prisma.shunItemConfigVersion.create({ data: {
      createdBy: sender.id, enabled: true, rules: {
        ...defaultShunItemRules,
        drops: { ...defaultShunItemRules.drops, CHECK_IN: { chance: 100, dailyChecks: 1 } },
      },
      definitions: { create: defaultShunItemDefinitions },
    } })
    await prisma.shunMasterSettings.upsert({
      where: { id: 1 }, create: { id: 1, config: defaultShunConfig }, update: {},
    })
    await updateShunConfig(sender.id, { ...defaultShunConfig, enabled: false, openHoursEnabled: false })
    await setShunEnabled(sender.id, true)
    for (const friend of [receiver, blocked]) {
      const [userAId, userBId] = [sender.id, friend.id].sort()
      await createV3Friendship(prisma, { data: { userAId, userBId } })
    }
    await prisma.block.create({ data: { blockerId: blocked.id, blockedId: sender.id } })

    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [sender.id])
      for (const code of ['FRIEND_GIFT', 'EXTRA_ATTEMPT'] as const) {
        for (let i = 0; i < 3; i++) {
          await postShunItemMovement(tx, {
            userId: sender.id, code, day, type: 'WEEKLY_REWARD', configVersion: config.version, requestKey: code + i,
          })
        }
      }
    })
    await assert.rejects(prisma.shunItemInventory.update({
      where: { userId_code: { userId: sender.id, code: 'EXTRA_ATTEMPT' } }, data: { available: -1 },
    }))

    const [retrySender, retryFriend, alternate] = await Promise.all([fixture(), fixture(), fixture()])
    const link = (friendId: string) => {
      const [userAId, userBId] = [retrySender.id, friendId].sort()
      return { userAId, userBId }
    }
    await createV3Friendship(prisma, { data: link(retryFriend.id) })
    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [retrySender.id])
      for (const requestKey of ['gift-failure-one', 'gift-failure-two']) await postShunItemMovement(tx, {
        userId: retrySender.id, code: 'FRIEND_GIFT', day, configVersion: config.version, type: 'WEEKLY_REWARD', requestKey,
      })
    })
    const giftTrigger = 'shun_qa_gift_' + randomUUID().replaceAll('-', '')
    assert.match(retryFriend.id, /^[a-z0-9]+$/)
    fixtureDdl(`CREATE TRIGGER ${giftTrigger} BEFORE INSERT ON Notification FOR EACH ROW SET NEW.id = IF(NEW.recipientId = '${retryFriend.id}', NULL, NEW.id)`)
    const retryIds = [randomUUID(), randomUUID()]
    try {
      for (const id of retryIds) await assert.rejects(sendShunItemGift(retrySender.id, id, () => now), { code: 'P2011' })
    } finally {
      fixtureDdl(`DROP TRIGGER ${giftTrigger}`)
    }
    const intents = await prisma.shunItemGiftIntent.findMany({ where: { senderId: retrySender.id } })
    assert.equal(intents.length, 2)
    assert.ok(intents.every((intent) => intent.status === 'PENDING' && intent.receiverId === retryFriend.id))
    assert.equal(await prisma.shunItemGift.count({ where: { senderId: retrySender.id } }), 0)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: retrySender.id, type: 'GIFT_SENT' } }), 0)
    assert.equal(await prisma.shunItemInventory.findUniqueOrThrow({
      where: { userId_code: { userId: retrySender.id, code: 'FRIEND_GIFT' } },
    }).then(({ available }) => available), 2)
    await createV3Friendship(prisma, { data: link(alternate.id) })

    const midnight = new Date(day + 'T00:00:00+08:00')
    const beforeMidnight = new Date(midnight.getTime() + 86_399_000)
    const afterMidnight = new Date(midnight.getTime() + 86_400_000)
    // Use the recorded clock for the midnight pair so the intent is only one second old.
    await prisma.shunItemGiftIntent.updateMany({ where: { senderId: retrySender.id }, data: { createdAt: beforeMidnight } })
    const expected = intents.find(({ requestKey }) => requestKey === 'gift:' + retryIds[0])
    assert.ok(expected)
    const replays = await Promise.all(retryIds.slice(0, 1).concat(retryIds[0]).map((id) =>
      sendShunItemGift(retrySender.id, id, () => afterMidnight)))
    assert.deepEqual(replays[0], replays[1])
    assert.equal(replays[0].receiver?.uid, retryFriend.uid)
    assert.equal(replays[0].code, expected.code)
    assert.equal(await prisma.notification.count({ where: { recipientId: retryFriend.id, key: `shun:${replays[0].id}:item-gift` } }), 1)
    assert.equal(await prisma.shunItemDaily.findUniqueOrThrow({
      where: { userId_day: { userId: retryFriend.id, day: shunDay(afterMidnight) } },
    }).then(({ giftsReceived }) => giftsReceived), 1)
    await deleteV3Friendship(prisma, { where: { userAId_userBId: link(retryFriend.id) } })
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(sendShunItemGift(retrySender.id, retryIds[1], () => afterMidnight), { code: 'NO_GIFT_FRIEND' })
    }
    assert.equal(await prisma.shunItemGiftIntent.findUniqueOrThrow({
      where: { senderId_requestKey: { senderId: retrySender.id, requestKey: 'gift:' + retryIds[1] } },
    }).then(({ status }) => status), 'TERMINATED')
    assert.equal(await prisma.shunItemGift.count({ where: { senderId: retrySender.id } }), 1)
    assert.equal(await prisma.shunItemInventory.count({ where: { userId: alternate.id } }), 0)
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, retrySender.id)), [])
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, retryFriend.id)), [])

    const firstGift = randomUUID()
    const [one, replay] = await Promise.all([
      sendShunItemGift(sender.id, firstGift, () => now), sendShunItemGift(sender.id, firstGift, () => now),
    ])
    assert.equal(one.receiver?.uid, receiver.uid)
    assert.deepEqual(replay, one)
    // V4.2.1 双向赠礼：赠送者与收礼者各自独立获得一件赠礼专属池道具。
    assert.ok(one.rewardCode, '赠送者必须获得随机回礼')
    assert.notEqual(one.rewardCode, 'FRIEND_GIFT', '赠礼回礼不得再是天使的礼物')
    const rewardEntries = await prisma.shunItemEntry.findMany({ where: { userId: sender.id, type: 'GIFT_REWARD' } })
    assert.equal(rewardEntries.length, 1)
    assert.equal(rewardEntries[0].code, one.rewardCode)
    assert.equal(rewardEntries[0].availableDelta, 1)
    assert.equal(await prisma.shunItemGift.findFirstOrThrow({
      where: { senderId: sender.id, receiverId: receiver.id },
    }).then((gift) => gift.rewardEntryId), rewardEntries[0].id)
    // 每日收礼上限已从 2 收紧到 1：首位好友收下后当天不再接受任何好友赠礼。
    const remainingGiftCalls = await Promise.allSettled(Array.from({ length: 3 }, () =>
      sendShunItemGift(sender.id, randomUUID(), () => now)))
    assert.equal(remainingGiftCalls.filter((result) => result.status === 'fulfilled').length, 0)
    assert.equal(await prisma.shunItemGift.count({ where: { senderId: sender.id, receiverId: receiver.id } }), 1)
    assert.equal(await prisma.shunItemDaily.findUnique({
      where: { userId_day: { userId: receiver.id, day } },
    }).then((row) => row?.giftsReceived), 1)
    // 赠送者净变化为 0：消耗 1 个天使的礼物、获得 1 个回礼。
    const senderGiftStock = await prisma.shunItemInventory.findUniqueOrThrow({
      where: { userId_code: { userId: sender.id, code: 'FRIEND_GIFT' } },
    })
    assert.equal(senderGiftStock.available, 2)
    assert.equal(await prisma.shunItemInventory.count({ where: { userId: { in: [blocked.id, unrelated.id] } } }), 0)

    const initialExtra = await prisma.shunItemInventory.findUniqueOrThrow({ where: { userId_code: { userId: sender.id, code: 'EXTRA_ATTEMPT' } } })
    const beforeExtra = await shunStatus(sender.id)
    const extraRequest = randomUUID()
    const applied = await Promise.all(Array.from({ length: 3 }, () =>
      applyShunExtraAttempt(sender.id, extraRequest, () => now)))
    assert.deepEqual(applied, Array.from({ length: 3 }, () => ({ applied: true, day })))
    const more = await Promise.allSettled(Array.from({ length: initialExtra.available }, () =>
      applyShunExtraAttempt(sender.id, randomUUID(), () => now)))
    assert.equal(more.filter((result) => result.status === 'fulfilled').length, initialExtra.available - 1)
    assert.equal(more.filter(result => result.status === 'rejected' && result.reason?.code === 'ITEM_STOCK').length, 1)
    assert.equal((await shunStatus(sender.id)).remaining, beforeExtra.remaining + initialExtra.available)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: sender.id, type: 'USED', code: 'EXTRA_ATTEMPT' } }), initialExtra.available)
    assert.equal(await prisma.shunItemInventory.findUniqueOrThrow({ where: { userId_code: { userId: sender.id, code: 'EXTRA_ATTEMPT' } } }).then(row => row.available), 0)

    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, receiver.id)), [])
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, sender.id)), [])
    assert.equal(await prisma.pointLog.count({ where: { userId: { in: [sender.id, receiver.id, blocked.id, unrelated.id] } } }), 0)

    // Sunday-to-Monday boundary in Asia/Shanghai, with a one-millisecond gap.
    const boundaryUser = await fixture()
    const sunday = new Date('2026-11-29T15:59:59.999Z')
    const mondayBoundary = new Date('2026-11-29T16:00:00.000Z')
    assert.equal(shunDay(sunday), '2026-11-29')
    assert.equal(shunDay(mondayBoundary), '2026-11-30')
    assert.equal(getShanghaiWeekKey(sunday), '2026-11-23')
    assert.equal(getShanghaiWeekKey(mondayBoundary), '2026-11-30')
    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [boundaryUser.id])
      for (let n = 0; n < 6; n++) await postShunItemMovement(tx, {
        userId: boundaryUser.id, code: 'EXTRA_ATTEMPT', day: shunDay(sunday),
        configVersion: config.version, type: 'WEEKLY_REWARD', requestKey: 'midnight-seed-' + n,
      })
    })
    const midnightKey = randomUUID()
    const sundayResult = await applyShunExtraAttempt(boundaryUser.id, midnightKey, () => sunday)
    const [midnightReplay, ...midnightAttempts] = await Promise.allSettled([
      applyShunExtraAttempt(boundaryUser.id, midnightKey, () => mondayBoundary),
      ...Array.from({ length: 6 }, () => applyShunExtraAttempt(boundaryUser.id, randomUUID(), () => mondayBoundary)),
    ])
    assert.deepEqual(midnightReplay, { status: 'fulfilled', value: sundayResult })
    assert.equal(midnightAttempts.filter(({ status }) => status === 'fulfilled').length, 5)
    assert.equal(midnightAttempts.filter(result => result.status === 'rejected' && result.reason?.code === 'ITEM_STOCK').length, 1)
    const boundaryDays = await prisma.shunItemDaily.findMany({
      where: { userId: boundaryUser.id }, orderBy: { day: 'asc' },
      select: { day: true, extraAttemptsGranted: true, extraAttemptsUsed: true },
    })
    assert.deepEqual(boundaryDays, [
      { day: '2026-11-29', extraAttemptsGranted: 1, extraAttemptsUsed: 0 },
      { day: '2026-11-30', extraAttemptsGranted: 5, extraAttemptsUsed: 0 },
    ])
    assert.equal(await prisma.shunItemInventory.findUniqueOrThrow({
      where: { userId_code: { userId: boundaryUser.id, code: 'EXTRA_ATTEMPT' } },
    }).then(({ available }) => available), 0)
    assert.equal(await prisma.pointLog.count({ where: { userId: boundaryUser.id } }), 0)
    console.log('PASS EXTRA-MIDNIGHT-WEEK', JSON.stringify(boundaryDays))

    const earnedAt = new Date()
    const earnedDay = shunDay(earnedAt)
    const checkInFact = await prisma.growthTaskCompletion.create({ data: {
      userId: unrelated.id, taskCode: 'DAILY_CHECKIN', periodKey: earnedDay, sourceEventId: 'test-checkin', completedAt: earnedAt,
    } })
    const receipt = { sourceType_sourceId: { sourceType: 'TASK', sourceId: checkInFact.id } }
    const trigger = 'shun_qa_' + randomUUID().replaceAll('-', '')
    assert.match(unrelated.id, /^[a-z0-9]+$/)
    fixtureDdl(
      `CREATE TRIGGER ${trigger} BEFORE INSERT ON ShunItemEntry FOR EACH ROW SET NEW.availableDelta = IF(NEW.userId = '${unrelated.id}' AND NEW.type = 'COMMUNITY_DROP', 0, NEW.availableDelta)`,
    )
    let originalRolls: { dropRoll: number; itemRoll: number } | undefined
    try {
      for (let sweep = 0; sweep < 4; sweep++) await runShunItemRewardSweep()
      const failed = await prisma.shunItemRewardEvent.findUniqueOrThrow({ where: receipt })
      assert.equal(failed.processedAt, null)
      assert.equal(failed.attempts, 1)
      assert.equal(await prisma.shunItemInventory.count({ where: { userId: unrelated.id } }), 0)
      originalRolls = { dropRoll: failed.dropRoll, itemRoll: failed.itemRoll }
    } finally {
      fixtureDdl(`DROP TRIGGER ${trigger}`)
    }
    await prisma.shunItemRewardEvent.update({ where: receipt, data: { retryAt: new Date(0) } })
    await Promise.all([runShunItemRewardSweep(), runShunItemRewardSweep()])
    assert.deepEqual(await prisma.shunItemRewardEvent.findUniqueOrThrow({
      where: receipt, select: { dropRoll: true, itemRoll: true },
    }), originalRolls)
    await runShunItemRewardSweep()
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: unrelated.id, type: 'COMMUNITY_DROP' } }), 1)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: unrelated.id, type: 'DAILY_MAIN' } }), 0)
    const completedAt = new Date()
    const accrued = await seedCompletedDay(unrelated.id, completedAt, 'daily', 0, true)
    await prisma.user.update({ where: { id: unrelated.id }, data: { points: accrued } })
    await withNotificationFailure(unrelated.id, runShunItemRewardSweep)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: unrelated.id, type: 'DAILY_MAIN' } }), 0)
    const dailyErrors = await prisma.shunItemRewardEvent.count({ where: { userId: unrelated.id, attempts: { gt: 0 }, processedAt: null } })
    assert.ok(dailyErrors > 0)
    await prisma.shunItemRewardEvent.updateMany({ where: { userId: unrelated.id, processedAt: null }, data: { retryAt: new Date(0) } })
    for (let pass = 0; pass < 3; pass++) await runShunItemRewardSweep()
    assert.deepEqual(await prisma.shunItemDaily.findUnique({
      where: { userId_day: { userId: unrelated.id, day: earnedDay } },
      select: { mainGranted: true, behaviorGranted: true },
    }), { mainGranted: true, behaviorGranted: true })
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: unrelated.id, type: 'DAILY_MAIN' } }), 1)
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, unrelated.id)), [])

    await prisma.block.create({ data: { blockerId: sender.id, blockedId: unrelated.id } })
    const target = await fixture(60)
    const [userAId, userBId] = [sender.id, target.id].sort()
    await createV3Friendship(prisma, { data: { userAId, userBId } })
    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [sender.id, target.id])
      for (const code of ['DOUBLE_AMOUNT', 'EXTRA_SUSPECT', 'TARGET_FRIEND'] as const) {
        await postShunItemMovement(tx, {
          userId: sender.id, code, day, type: 'WEEKLY_REWARD', configVersion: config.version, requestKey: 'seed:' + code,
        })
      }
      for (const code of ['RETRY_CAPTURE', 'REVENGE'] as const) {
        await postShunItemMovement(tx, {
          userId: target.id, code, day, type: 'WEEKLY_REWARD', configVersion: config.version, requestKey: 'seed:' + code,
        })
      }
    })
    await setShunItemPending(sender.id, 'DOUBLE_AMOUNT', randomUUID(), false)
    await assert.rejects(shunAttempt(sender.id, randomUUID(), undefined, target.id), { code: 'ITEM_PENDING' })
    const takeId = randomUUID()
    const doubled = await shunAttempt(sender.id, takeId)
    assert.ok(!('outcome' in doubled))
    assert.equal((await shunAttempt(sender.id, takeId)).id, doubled.id)
    const actual = await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: doubled.id } })
    assert.equal(actual.victimId, target.id)
    assert.equal(actual.amount, actual.rolled)
    assert.equal(doubled.amount, actual.amount * 2)
    const cardLegs = await prisma.pointLog.findMany({
      where: { businessKey: { startsWith: 'shun:' + doubled.id + ':' } },
      select: { userId: true, action: true, points: true, reason: true },
    })
    assert.equal(cardLegs.length, 3)
    assert.equal(cardLegs.find(leg => leg.userId === target.id && leg.action === 'SHUN_STEAL')?.points, -actual.amount)
    assert.equal(cardLegs.find(leg => leg.userId === sender.id && leg.action === 'SHUN_STEAL')?.points, actual.amount)
    assert.equal(cardLegs.find(leg => leg.userId === sender.id && leg.reason === '碌卡系统补贴')?.points, actual.amount)
    assert.equal((await shunStatus(sender.id, true)).todayLedger?.taken, actual.amount * 2)
    assert.equal((await shunStatus(target.id, true)).todayLedger?.lost, actual.amount)
    assert.equal(await prisma.shunItemPending.count({ where: { userId: sender.id } }), 0)
    const options = await shunCapture(target.id, doubled.id)
    assert.ok('candidates' in options && options.candidates)
    const wrong = options.candidates.find((candidate) => candidate.uid !== sender.uid)
    assert.ok(wrong)
    const failed = await shunCapture(target.id, doubled.id, { mode: options.mode, uid: wrong.uid })
    assert.ok('record' in failed)
    assert.equal(failed.record?.result, 'FAILED')
    const beforeRecovery = await prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: { points: true } })
    await rejectNotificationFor(target.id, () => retryShunCapture(target.id, doubled.id))
    assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: { points: true } }), beforeRecovery)
    assert.equal(await prisma.shunItemRoundEffect.count({ where: { roundId: doubled.id, code: 'RETRY_CAPTURE' } }), 0)
    const recovery = await Promise.all([retryShunCapture(target.id, doubled.id), retryShunCapture(target.id, doubled.id)])
    assert.deepEqual(recovery, [{ recovered: actual.amount }, { recovered: actual.amount }])
    const revoked = await prisma.pointLog.findMany({ where: { businessKey: 'shun:' + doubled.id + ':card-revoke:' + sender.id } })
    assert.equal(revoked.length, 1)
    assert.equal(revoked[0].points, -actual.amount)
    assert.equal(revoked[0].reversalOfBusinessKey, 'shun:' + doubled.id + ':card-subsidy:' + sender.id)
    assert.equal((await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: doubled.id } })).result, 'FAILED')
    const beforeRevenge = await prisma.user.findUniqueOrThrow({ where: { id: sender.id }, select: { points: true } })
    const poolBefore = await prisma.shunItemDaily.findUnique({ where: { userId_day: { userId: target.id, day } } })
    const victimStatusBefore = await shunStatus(sender.id)
    const actorStatusBefore = await shunStatus(target.id)
    await rejectNotificationFor(sender.id, () => settleShunRevenge(target.id, doubled.id))
    assert.deepEqual(await prisma.shunItemDaily.findUnique({ where: { userId_day: { userId: target.id, day } } }), poolBefore)
    assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: sender.id }, select: { points: true } }), beforeRevenge)
    assert.equal(await prisma.shunItemRoundEffect.count({ where: { roundId: doubled.id, code: 'REVENGE' } }), 0)
    const revenge = await Promise.all([settleShunRevenge(target.id, doubled.id), settleShunRevenge(target.id, doubled.id)])
    assert.deepEqual(revenge[0], revenge[1])
    const pool = await prisma.shunItemDaily.findUnique({ where: { userId_day: { userId: target.id, day } } })
    assert.deepEqual(pool, poolBefore, 'revenge must not touch either extra attempt counter')
    assert.equal((await shunStatus(target.id)).remaining, actorStatusBefore.remaining)
    assert.equal((await shunStatus(sender.id)).received, victimStatusBefore.received)
    assert.equal((await shunStatus(target.id)).received, actorStatusBefore.received)
    const senderHistory = await shunRecords(sender.id, 'in')
    const reverse = senderHistory.records.find(row => row.id.startsWith('revenge-'))
    assert.ok(reverse)
    assert.equal(reverse.amount, revenge[0].amount)
    assert.deepEqual((await shunRecords(sender.id, 'in', undefined, reverse.id)).focused, reverse)
    assert.equal((await shunRecords(target.id, 'out', undefined, reverse.id)).focused?.id, reverse.id)
    assert.equal((await shunRecords(blocked.id, 'in', undefined, reverse.id)).focused, null)
    await assert.rejects(shunRecords(blocked.id, 'in', reverse.id), { code: 'CURSOR' })
    assert.equal(await prisma.shunItemRoundEffect.count({ where: { roundId: doubled.id } }), 3)
    const wallets = await prisma.user.findMany({ where: { id: { in: [sender.id, target.id] } }, select: { points: true } })
    assert.equal(wallets.reduce((total, row) => total + row.points, 0), 70)
    const settledLegs = await prisma.pointLog.findMany({
      where: { businessKey: { startsWith: 'shun:' + doubled.id + ':' } },
      select: { businessKey: true },
    })
    // Preserve the six existing transfer/recovery/revenge legs; the card adds precisely two.
    const cardPrefix = 'shun:' + doubled.id + ':card-'
    assert.equal(settledLegs.length, 8)
    assert.equal(settledLegs.filter(leg => !leg.businessKey?.startsWith(cardPrefix)).length, 6)
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, sender.id)), [])
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, target.id)), [])


    // Every original successful capture permits one revenge, including when the
    // original actor is already at the regular cap or the shared seven-slot cap.
    for (const received of [0, 1, 2, 3, 4, 7]) {
      const [originalActor, capturer] = await Promise.all([fixture(20), fixture(20)])
      const pair = [originalActor.id, capturer.id].sort()
      await createV3Friendship(prisma, { data: { userAId: pair[0], userBId: pair[1] } })
      const record = await prisma.shunMasterRound.create({ data: {
        actorId: originalActor.id, victimId: capturer.id, requestId: randomUUID(), day,
        rolled: 1, amount: 1, result: 'SUCCESS', goldenUntil: now, candidates: [],
      } })
      const quotaActors = await Promise.all(Array.from({ length: received }, () => fixture()))
      const quotaRounds = quotaActors.map(quotaActor => ({
        actorId: quotaActor.id, victimId: originalActor.id, requestId: randomUUID(), day,
        rolled: 1, amount: 1, goldenUntil: now, candidates: [],
      }))
      if (quotaRounds.length) await prisma.shunMasterRound.createMany({ data: quotaRounds })
      await shunTransaction(async (tx) => {
        await lockShunItemUsers(tx, [capturer.id])
        await postShunItemMovement(tx, {
          userId: capturer.id, code: 'REVENGE', day, type: 'WEEKLY_REWARD', configVersion: config.version, requestKey: randomUUID(),
        })
      })
      assert.equal((await shunStatus(originalActor.id)).received, received)
      assert.equal((await shunStatus(capturer.id)).received, 1)
      const [one, replay] = await Promise.all([
        settleShunRevenge(capturer.id, record.id, () => now),
        settleShunRevenge(capturer.id, record.id, () => now),
      ])
      assert.deepEqual(replay, one)
      assert.ok(one.amount >= 1 && one.amount <= 3)
      assert.equal((await shunStatus(originalActor.id)).received, received)
      assert.equal((await shunStatus(capturer.id)).received, 1)
      assert.equal(await prisma.shunItemRoundEffect.count({ where: { roundId: record.id, code: 'REVENGE' } }), 1)
      assert.equal((await prisma.shunItemInventory.findUniqueOrThrow({
        where: { userId_code: { userId: capturer.id, code: 'REVENGE' } },
      })).available, 0)
      const legs = await prisma.pointLog.findMany({ where: { businessKey: { startsWith: 'shun:' + record.id + ':revenge:take:' } } })
      assert.equal(legs.length, 2)
      assert.equal(legs.find(leg => leg.userId === originalActor.id)?.points, -one.amount)
      assert.equal(legs.find(leg => leg.userId === capturer.id)?.points, one.amount)
      if (received === 7) {
        assert.equal((await shunTargetFriends(capturer.id)).eligibleIds.includes(originalActor.id), false)
      }
      // Keep synthetic participants out of the subsequent ordinary target analytics.
      await prisma.user.updateMany({ where: { id: { in: [originalActor.id, capturer.id] } }, data: { points: 0 } })
    }

    const audited = await auditShunRevengeDay(prisma, day, null)
    assert.ok(audited.verified >= 7)
    assert.equal(audited.missingOrInvalidEffect + audited.itemMismatch + audited.feeMismatch, 0)
    console.log('best-bad-friend-history-audit-real-mysql: successful receipts and item debits reconcile')
    console.log('best-bad-friend-real-mysql: 0,1,2,3,4,7, quota unchanged, one item, two fee legs, shared cap remains')

    // The earlier gift can randomly award EXTRA_SUSPECT. Reservation expiry
    // must restore the actual starting inventory regardless of that reward.
    const beforePending = await prisma.shunItemInventory.findUniqueOrThrow({
      where: { userId_code: { userId: sender.id, code: 'EXTRA_SUSPECT' } },
      select: { available: true, pending: true },
    })
    assert.ok(beforePending.available >= 1)
    await setShunItemPending(sender.id, 'EXTRA_SUSPECT', randomUUID(), false)
    const duringPending = await prisma.shunItemInventory.findUniqueOrThrow({
      where: { userId_code: { userId: sender.id, code: 'EXTRA_SUSPECT' } },
      select: { available: true, pending: true },
    })
    assert.deepEqual(duringPending, { available: beforePending.available - 1, pending: beforePending.pending + 1 })
    await prisma.shunItemPending.update({ where: { userId: sender.id }, data: { day: shunDay(new Date(now.getTime() - 86_400_000)) } })
    const restored = await shunItemBox(sender.id)
    assert.ok(restored.enabled && 'items' in restored)
    assert.equal(restored.items.find(({ code }) => code === 'EXTRA_SUSPECT')?.available, beforePending.available)

    const trapVictim = await fixture(40)
    await setShunItemPending(sender.id, 'EXTRA_SUSPECT', randomUUID(), false)
    const trapped = await shunAttempt(sender.id, randomUUID())
    await rejectNotificationFor(trapVictim.id, () => shunSendNotification(sender.id, trapped.id, '隔离测试匿名留言'))
    assert.equal(await prisma.shunMasterAnonymousLetter.count({ where: { roundId: trapped.id } }), 0)
    assert.equal((await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: trapped.id } })).notifyStatus, 'PENDING')
    await Promise.all(Array.from({ length: 2 }, () => shunSendNotification(sender.id, trapped.id, '隔离测试匿名留言')))
    assert.equal(await prisma.shunMasterAnonymousLetter.count({ where: { roundId: trapped.id } }), 1)
    const delivered = await prisma.notification.findMany({ where: { recipientId: trapVictim.id, key: `shun:${trapped.id}:taken-letter` } })
    assert.equal(delivered.length, 1)
    assert.equal(delivered[0].actorId, null)
    const originalRound = await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: trapped.id } })
    const duplicate = originalRound.goldenDecoyId!
    assert.ok(duplicate)
    const original = [sender.id, duplicate, ...(originalRound.candidates as string[]).filter((id) => id !== sender.id && id !== duplicate)]
    const replaceIndex = 2
    assert.ok(replaceIndex >= 0)
    const corrupt = original.map((id, index) => index === replaceIndex ? duplicate : id)
    await prisma.shunMasterRound.update({ where: { id: trapped.id }, data: { candidates: corrupt } })
    await assert.rejects(shunCapture(trapVictim.id, trapped.id, { mode: 3, uid: sender.uid }), { code: 'MODE_CHANGED' })
    assert.deepEqual((await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: trapped.id } })).candidates, corrupt)
    const [golden, concurrentRead] = await Promise.all([
      shunCapture(trapVictim.id, trapped.id), shunCapture(trapVictim.id, trapped.id),
    ])
    assert.deepEqual(golden.candidates, concurrentRead.candidates)
    assert.equal(new Set(golden.candidates?.map(({ uid }) => uid)).size, 3)
    assert.ok(!JSON.stringify(golden).includes(sender.id))
    const repaired = await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: trapped.id } })
    const repairedIds = repaired.candidates as string[]
    assert.equal(new Set(repairedIds).size, 4)
    assert.equal(repairedIds.includes(trapVictim.id), false)
    for (const [index, id] of original.entries()) if (index !== replaceIndex) assert.equal(repairedIds[index], id)
    for (const field of ['goldenUntil', 'goldenDecoyId', 'capturedAt', 'selectedId', 'result', 'amount', 'mode'] as const) {
      assert.deepEqual(repaired[field], originalRound[field], field)
    }
    assert.equal(golden.mode, 3)
    assert.equal(golden.candidates?.length, 3)
    const reread = await shunCapture(trapVictim.id, trapped.id)
    assert.deepEqual(reread.candidates, golden.candidates)
    await prisma.shunMasterRound.update({ where: { id: trapped.id }, data: { goldenUntil: new Date(Date.now() - 1000) } })
    await assert.rejects(shunCapture(trapVictim.id, trapped.id, { mode: 3, uid: sender.uid }), { code: 'MODE_CHANGED' })
    const normal = await shunCapture(trapVictim.id, trapped.id)
    assert.equal(normal.mode, 4)
    assert.equal(normal.candidates?.length, 4)

    const chosen = await fixture(30)
    const [left, right] = [sender.id, chosen.id].sort()
    await createV3Friendship(prisma, { data: { userAId: left, userBId: right } })
    await deleteV3Friendship(prisma, { where: { userAId_userBId: { userAId: left, userBId: right } } })
    await assert.rejects(shunAttempt(sender.id, randomUUID(), undefined, chosen.id), { code: 'FRIEND_UNAVAILABLE' })
    await createV3Friendship(prisma, { data: { userAId: left, userBId: right } })
    const directed = await shunAttempt(sender.id, randomUUID(), undefined, chosen.id)
    assert.ok(!('outcome' in directed), 'expected an ordinary take')
    assert.equal(directed.person?.uid, chosen.uid)
    assert.equal(await prisma.shunItemRoundEffect.count({ where: { roundId: directed.id, code: 'TARGET_FRIEND' } }), 1)

    const [drainedActor, compensatedVictim] = await Promise.all([fixture(), fixture(40)])
    const [pairA, pairB] = [drainedActor.id, compensatedVictim.id].sort()
    await createV3Friendship(prisma, { data: { userAId: pairA, userBId: pairB } })
    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [drainedActor.id, compensatedVictim.id])
      for (const [userId, code] of [[drainedActor.id, 'TARGET_FRIEND'], [compensatedVictim.id, 'RETRY_CAPTURE']] as const) {
        await postShunItemMovement(tx, {
          userId, code, day, type: 'WEEKLY_REWARD', configVersion: config.version, requestKey: 'compensation:' + code,
        })
      }
    })
    const claim = await shunAttempt(drainedActor.id, randomUUID(), undefined, compensatedVictim.id)
    assert.ok(!('outcome' in claim), 'expected an ordinary take')
    const guess = await shunCapture(compensatedVictim.id, claim.id)
    assert.ok(guess.candidates && guess.mode)
    const decoy = guess.candidates.find((candidate) => candidate.uid !== drainedActor.uid)
    assert.ok(decoy)
    await shunCapture(compensatedVictim.id, claim.id, { mode: guess.mode, uid: decoy.uid })
    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [drainedActor.id])
      await consumeRegistrationFee(tx, {
        userId: drainedActor.id, amount: claim.amount, action: 'ACTIVITY_REGISTRATION_FEE',
        reason: 'Synthetic compensation fixture', businessKey: 'fixture-spend:' + claim.id,
      })
    })
    const beforeCompensated = await prisma.shunMasterSettings.findUniqueOrThrow({ where: { id: 1 } })
    assert.deepEqual(await retryShunCapture(compensatedVictim.id, claim.id), { recovered: claim.amount })
    assert.deepEqual(await retryShunCapture(compensatedVictim.id, claim.id), { recovered: claim.amount })
    const afterCompensated = await prisma.shunMasterSettings.findUniqueOrThrow({ where: { id: 1 } })
    assert.equal(afterCompensated.compensated - beforeCompensated.compensated, claim.amount)
    assert.equal(await prisma.user.findUniqueOrThrow({ where: { id: drainedActor.id } }).then((row) => row.points), 0)
    assert.equal(await prisma.user.findUniqueOrThrow({ where: { id: compensatedVictim.id } }).then((row) => row.points), 40)
    assert.equal(await prisma.pointLog.count({
      where: { userId: compensatedVictim.id, action: 'SHUN_COMPENSATION', points: claim.amount },
    }), 1)
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, compensatedVictim.id)), [])

    const cappedVictim = await fixture(70)
    const ordinary = await Promise.all(Array.from({ length: 4 }, () => fixture()))
    for (const actor of ordinary) {
      const otherTargets = await prisma.user.findMany({ where: { points: { gt: 0 }, id: { not: cappedVictim.id } }, select: { id: true } })
      if (otherTargets.length) await prisma.block.createMany({ data: otherTargets.map(({ id }) => ({ blockerId: actor.id, blockedId: id })) })
      await shunAttempt(actor.id, randomUUID(), undefined, { items: [] })
    }
    assert.equal((await shunStatus(cappedVictim.id)).received, 4)
    const contenders = await Promise.all(Array.from({ length: 5 }, () => fixture()))
    await createManyV3Friendships(prisma, { data: contenders.map(({ id }) => {
      const [userAId, userBId] = [id, cappedVictim.id].sort()
      return { userAId, userBId }
    }) })
    await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, contenders.map(({ id }) => id))
      for (const { id } of contenders) await postShunItemMovement(tx, {
        userId: id, code: 'TARGET_FRIEND', day, type: 'WEEKLY_REWARD',
        configVersion: config.version, requestKey: 'cap-test',
      })
    })
    assert.equal((await shunTargetFriends(contenders[0].id, { q: String(cappedVictim.uid) })).friends[0]?.id, cappedVictim.id)
    const directedRequests = await Promise.allSettled(contenders.map(({ id }) =>
      shunAttempt(id, randomUUID(), undefined, { friendId: cappedVictim.id, items: ['TARGET_FRIEND'] })))
    assert.equal(directedRequests.filter(({ status }) => status === 'fulfilled').length, 1)
    const taken = await prisma.shunMasterRound.findMany({ where: { victimId: cappedVictim.id, day } })
    assert.equal(taken.length, 5)
    const dayQuota = await readShunOrdinaryDayQuota(prisma, day, [cappedVictim.id])
    assert.deepEqual([...dayQuota.normal], [[cappedVictim.id, 4]])
    assert.deepEqual([...dayQuota.targetUsed], [cappedVictim.id])
    const noScope = await readShunOrdinaryDayQuota(prisma, day, [])
    assert.equal(noScope.normal.size + noScope.targetUsed.size, 0)
    assert.equal((await shunStatus(cappedVictim.id)).received, 5)
    assert.deepEqual((await shunTargetFriends(contenders[0].id, { q: cappedVictim.id })).friends, [])
    assert.equal(await prisma.pointLog.count({ where: {
      action: 'SHUN_STEAL', userId: { in: [cappedVictim.id, ...contenders.map(({ id }) => id), ...ordinary.map(({ id }) => id)] },
    } }), 10)
    const remainingStocks = await prisma.shunItemInventory.aggregate({
      where: { code: 'TARGET_FRIEND', userId: { in: contenders.map(({ id }) => id) } }, _sum: { available: true },
    })
    assert.equal(remainingStocks._sum.available, 4)

    const weeklyUser = await fixture()
    const currentMonday = new Date(getShanghaiWeekKey(now) + 'T00:00:00+08:00')
    const monday = new Date(currentMonday.getTime() - 7 * 86_400_000)
    const activation = new Date(monday.getTime() + 12 * 60 * 60_000)
    await prisma.shunItemConfigVersion.create({ data: { createdBy: sender.id, enabled: false, rules: defaultShunItemRules } })
    await prisma.shunItemConfigVersion.create({ data: {
      createdBy: sender.id, createdAt: activation, enabled: true,
      rules: { ...defaultShunItemRules, community: false }, definitions: { create: defaultShunItemDefinitions },
    } })
    let weeklyBalance = 0
    for (let index = 0; index < 7; index++) {
      const completedAt = new Date(monday.getTime() + (index * 24 + 15) * 60 * 60_000)
      weeklyBalance = await seedCompletedDay(weeklyUser.id, completedAt, `weekly-${index}`, weeklyBalance)
    }
    await prisma.user.update({ where: { id: weeklyUser.id }, data: { points: weeklyBalance } })
    await withNotificationFailure(weeklyUser.id, async () => {
      for (let sweep = 0; sweep < 3; sweep++) await runShunItemRewardSweep()
    })
    assert.equal(await prisma.shunItemWeeklyGrant.count({ where: { userId: weeklyUser.id } }), 0)
    assert.ok(await prisma.shunItemRewardEvent.count({ where: { userId: weeklyUser.id, attempts: { gt: 0 }, processedAt: null } }) > 0)
    await prisma.shunItemRewardEvent.updateMany({ where: { userId: weeklyUser.id, processedAt: null }, data: { retryAt: new Date(0) } })
    for (let sweep = 0; sweep < 12; sweep++) await runShunItemRewardSweep()
    assert.deepEqual(await prisma.shunItemWeeklyGrant.findMany({
      where: { userId: weeklyUser.id, weekStart: shunDay(monday) },
      orderBy: { milestone: 'asc' }, select: { milestone: true },
    }), [{ milestone: 3 }, { milestone: 5 }, { milestone: 7 }])
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: weeklyUser.id, type: 'DAILY_MAIN' } }), 7)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: weeklyUser.id, type: 'COMMUNITY_DROP' } }), 0)
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, weeklyUser.id)), [])
    assert.deepEqual(await shunTransaction((tx) => reconcileShunItemInventory(tx, sender.id)), [])
    const rollbackStock = await prisma.shunItemInventory.findMany({ where: { userId: sender.id }, orderBy: { code: 'asc' } })
    await assert.rejects(shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [sender.id])
      await postShunItemMovement(tx, {
        userId: sender.id, code: 'DOUBLE_AMOUNT', day, type: 'WEEKLY_REWARD',
        requestKey: 'forced-transaction-failure', configVersion: config.version,
      })
      throw new Error('QA rollback after posting inventory movement')
    }), /QA rollback after posting inventory movement/)
    assert.deepEqual(await prisma.shunItemInventory.findMany({
      where: { userId: sender.id }, orderBy: { code: 'asc' },
    }), rollbackStock)
    assert.equal(await prisma.shunItemEntry.count({
      where: { userId: sender.id, requestKey: 'forced-transaction-failure' },
    }), 0)
    const [ambusher, onlyTarget, decoyOne] = await Promise.all([fixture(), fixture(40), fixture()])
    const hidden = await prisma.user.findMany({
      where: { id: { notIn: [ambusher.id, onlyTarget.id] }, permanentlyOptedOutAt: null },
      select: { id: true },
    })
    const hiddenIds = hidden.map(({ id }) => id)
    const marker = new Date()
    await prisma.user.updateMany({ where: { id: { in: hiddenIds } }, data: { permanentlyOptedOutAt: marker } })
    try {
      await shunTransaction(async (tx) => {
        await lockShunItemUsers(tx, [ambusher.id])
        await postShunItemMovement(tx, {
          userId: ambusher.id, code: 'EXTRA_SUSPECT', day: shunDay(marker), type: 'WEEKLY_REWARD',
          requestKey: 'insufficient-decoys', configVersion: config.version,
        })
      })
      await setShunItemPending(ambusher.id, 'EXTRA_SUSPECT', randomUUID(), false)
      const before = await shunStatus(ambusher.id)
      await assert.rejects(shunAttempt(ambusher.id, randomUUID()), { code: 'NO_TARGET' })
      assert.equal((await shunStatus(ambusher.id)).remaining, before.remaining)
      assert.equal((await shunStatus(onlyTarget.id)).received, 0)
      assert.equal((await shunStatus(onlyTarget.id)).balance, 40)
      assert.equal(await prisma.shunMasterRound.count({ where: { actorId: ambusher.id } }), 0)
      assert.equal(await prisma.pointLog.count({ where: { userId: { in: [ambusher.id, onlyTarget.id] } } }), 0)
      assert.equal(await prisma.shunItemEntry.count({ where: { userId: ambusher.id, type: 'USED' } }), 0)
      assert.equal(await prisma.shunItemPending.count({ where: { userId: ambusher.id } }), 1)
      // With one real decoy, the ordinary two-person investigation remains
      // possible. The ineffective Ambush reservation must be unwound.
      await prisma.user.updateMany({ where: { id: decoyOne.id, permanentlyOptedOutAt: marker }, data: { permanentlyOptedOutAt: null } })
      const attempt = await shunAttempt(ambusher.id, randomUUID())
      const round = await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: attempt.id } })
      assert.equal(round.victimId, onlyTarget.id)
      assert.deepEqual(new Set(round.candidates as string[]), new Set([ambusher.id, decoyOne.id]))
      // Identical public display fields must not merge separate accounts.
      await prisma.user.updateMany({
        where: { id: { in: [ambusher.id, decoyOne.id] } },
        data: { nickname: 'QA Same Name', avatarUrl: '/qa-shun-same-avatar.png' },
      })
      const investigation = await shunCapture(onlyTarget.id, round.id)
      assert.deepEqual(investigation.candidates?.map(({ nickname }) => nickname), ['QA Same Name', 'QA Same Name'])
      assert.deepEqual(investigation.candidates?.map(({ avatarUrl }) => avatarUrl), ['/qa-shun-same-avatar.png', '/qa-shun-same-avatar.png'])
      assert.equal(investigation.mode, 2)
      assert.deepEqual(new Set(investigation.candidates?.map(({ uid }) => uid)), new Set([ambusher.uid, decoyOne.uid]))
      assert.ok('usedItems' in attempt, 'fixture must settle a take, not automatic defense')
      assert.equal(attempt.usedItems.some(({ code }) => code === 'EXTRA_SUSPECT'), false)
      assert.equal(await prisma.shunItemRoundEffect.count({ where: { roundId: round.id, code: 'EXTRA_SUSPECT' } }), 0)
      assert.equal(await prisma.shunItemEntry.count({ where: { userId: ambusher.id, type: 'USED' } }), 0)
      assert.equal(await prisma.shunItemPending.count({ where: { userId: ambusher.id } }), 0)
      const after = await shunItemBox(ambusher.id)
      assert.ok(after.enabled && 'items' in after)
      assert.equal(after.items.find(({ code }) => code === 'EXTRA_SUSPECT')?.available, 1)
    } finally {
      await prisma.user.updateMany({ where: { id: { in: hiddenIds }, permanentlyOptedOutAt: marker }, data: { permanentlyOptedOutAt: null } })
    }
    for (let mask = 0; mask < 8; mask++) {
      const codes = SHUN_ATTACK_CODES.filter((_, index) => Boolean(mask & (1 << index)))
      const [actor, victim] = await Promise.all([fixture(), fixture(42)])
      const [userAId, userBId] = [actor.id, victim.id].sort()
      await createV3Friendship(prisma, { data: { userAId, userBId } })
      const others = await prisma.user.findMany({ where: { points: { gt: 0 }, id: { not: victim.id } }, select: { id: true } })
      if (others.length) await prisma.block.createMany({ data: others.map(({ id }) => ({ blockerId: actor.id, blockedId: id })) })
      const friendId = codes.includes('TARGET_FRIEND') ? victim.id : undefined
      const requestId = randomUUID()
      if (codes.length) {
        await assert.rejects(shunAttempt(actor.id, requestId, undefined, { items: codes, friendId }), { code: 'ITEM_STOCK' })
        assert.equal((await shunStatus(victim.id)).balance, 42)
      }
      await shunTransaction(async tx => {
        await lockShunItemUsers(tx, [actor.id])
        for (const code of codes) await postShunItemMovement(tx, {
          userId: actor.id, code, day, type: 'WEEKLY_REWARD', configVersion: config.version, requestKey: 'matrix:' + code,
        })
      })
      const result = await shunAttempt(actor.id, requestId, undefined, { items: codes, friendId })
      assert.ok(!('outcome' in result), 'expected an ordinary take')
      assert.equal((await shunAttempt(actor.id, requestId, undefined, { items: codes, friendId })).id, result.id)
      assert.deepEqual(result.usedItems.map(item => item.code).sort(), [...codes].sort())
      const persisted = await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: result.id } })
      assert.equal(persisted.victimId, victim.id)
      assert.equal(result.amount, persisted.rolled * (codes.includes('DOUBLE_AMOUNT') ? 2 : 1))
      assert.equal((persisted.candidates as string[]).length, codes.includes('EXTRA_SUSPECT') ? 4 : 3)
      assert.equal((await shunStatus(actor.id)).balance, result.amount)
      assert.equal((await shunStatus(victim.id)).balance, 42 - persisted.rolled)
      assert.equal(await prisma.shunItemEntry.count({ where: { userId: actor.id, type: 'USED' } }), codes.length)
      if (codes.includes('DOUBLE_AMOUNT')) {
        const options = await shunCapture(victim.id, result.id)
        assert.ok('candidates' in options && typeof options.mode === 'number' && options.candidates?.some(person => person.uid === actor.uid))
        const answers = await Promise.all([
          shunCapture(victim.id, result.id, { mode: options.mode, uid: actor.uid }),
          shunCapture(victim.id, result.id, { mode: options.mode, uid: actor.uid }),
        ])
        for (const answer of answers) {
          assert.ok('record' in answer && answer.record?.result === 'SUCCESS')
          assert.equal(answer.record.amount, persisted.rolled)
          assert.equal(answer.record.recovered, persisted.rolled)
        }
        assert.equal((await shunStatus(actor.id)).balance, 0, '本金和系统补贴各撤回一次')
        const subsidyRevokes = await prisma.pointLog.count({
          where: { businessKey: 'shun:' + result.id + ':card-revoke:' + actor.id, points: -persisted.rolled },
        })
        assert.equal(subsidyRevokes, 1)
      }
      assert.deepEqual(await shunTransaction(tx => reconcileShunItemInventory(tx, actor.id)), [])
    }
  } finally {
    if (previous === undefined) delete process.env.SHUN_ITEMS_ENABLED
    else process.env.SHUN_ITEMS_ENABLED = previous
    await prisma.$disconnect()
  }
})
