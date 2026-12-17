import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { PrismaClient } from '@prisma/client'

const QA_URL = process.env.REDEMPTION_QA_DATABASE_URL || ''
const skip = !QA_URL
if (QA_URL) process.env.DATABASE_URL = QA_URL

const prisma = new PrismaClient(QA_URL ? { datasources: { db: { url: QA_URL } } } : undefined)
let service: typeof import('../lib/redemption-center')
let notifications: typeof import('../lib/redemption-notifications')
let badgeId = ''
let qaOpsAdminId = ''
const createdUserIds: string[] = []
const createdCampaignIds: string[] = []

function suffix() {
  return randomUUID().replace(/-/g, '').slice(0, 10)
}

async function createUser(label: string) {
  const key = `${label}-${suffix()}`
  const user = await prisma.user.create({
    data: {
      username: key,
      usernameNormalized: key.toLowerCase(),
      passwordHash: 'qa-only',
      nickname: key,
      points: 0,
      status: 'ACTIVE',
    },
    select: { id: true, uid: true },
  })
  createdUserIds.push(user.id)
  return user
}

async function createCampaign(codeCount: number) {
  const campaign = await prisma.redemptionCampaign.create({
    data: {
      name: `QA 兑换活动 ${suffix()}`,
      status: 'ACTIVE',
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 3_600_000),
      rewardType: 'BADGE_AND_POINTS',
      badgeId,
      badgeName: 'QA 兑换勋章',
      pointsAmount: 10,
      createdById: 'qa-admin',
    },
  })
  createdCampaignIds.push(campaign.id)
  const codes: string[] = []
  for (let index = 0; index < codeCount; index += 1) {
    const code = service.generateRedemptionCode()
    codes.push(code)
    await prisma.redemptionCode.create({
      data: {
        campaignId: campaign.id,
        code,
        batchId: `qa-${suffix()}`,
        rewardSnapshot: {
          type: 'BADGE_AND_POINTS',
          badgeId,
          badgeName: 'QA 兑换勋章',
          badgeIconUrl: null,
          pointsAmount: 10,
        },
      },
    })
  }
  return { campaign, codes }
}

before(async () => {
  if (skip) return
  service = await import('../lib/redemption-center')
  notifications = await import('../lib/redemption-notifications')
  const badge = await prisma.badge.create({
    data: {
      name: `QA 兑换勋章 ${suffix()}`,
      slug: `qa-redemption-${suffix()}`,
      code: `QA_REDEMPTION_${suffix().toUpperCase()}`,
      description: '隔离 MySQL 兑换测试',
    },
    select: { id: true },
  })
  badgeId = badge.id
  const opsAdmin = await createUser('qa-v12-ops-admin')
  qaOpsAdminId = opsAdmin.id
})

after(async () => {
  if (skip) { await prisma.$disconnect(); return }
  await prisma.redemptionRecord.deleteMany({ where: { campaignId: { in: createdCampaignIds } } }).catch(() => undefined)
  await prisma.redemptionCode.deleteMany({ where: { campaignId: { in: createdCampaignIds } } }).catch(() => undefined)
  await prisma.redemptionCampaign.deleteMany({ where: { id: { in: createdCampaignIds } } }).catch(() => undefined)
  await prisma.userBadgeSource.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => undefined)
  await prisma.userBadge.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => undefined)
  await prisma.pointLog.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => undefined)
  await prisma.badge.deleteMany({ where: { id: badgeId } }).catch(() => undefined)
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => undefined)
  await prisma.$disconnect()
})

test('同一兑换码并发：仅一个用户成功，账务与勋章只发放一次', { skip }, async () => {
  const { campaign, codes } = await createCampaign(1)
  const userA = await createUser('qa-a')
  const userB = await createUser('qa-b')
  const results = await Promise.allSettled([
    service.redeemCode(userA.id, codes[0]),
    service.redeemCode(userB.id, codes[0]),
  ])
  const fulfilled = results.filter((result) => result.status === 'fulfilled')
  const rejected = results.filter((result) => result.status === 'rejected') as PromiseRejectedResult[]
  assert.equal(fulfilled.length, 1)
  assert.equal(rejected.length, 1)
  assert.equal((rejected[0].reason as { code?: string }).code, 'CODE_USED')

  const [codeRow, records, logs] = await Promise.all([
    prisma.redemptionCode.findUniqueOrThrow({ where: { code: codes[0] } }),
    prisma.redemptionRecord.count({ where: { campaignId: campaign.id } }),
    prisma.pointLog.count({ where: { userId: { in: [userA.id, userB.id] } } }),
  ])
  assert.equal(codeRow.status, 'REDEEMED')
  assert.equal(records, 1)
  assert.equal(logs, 1)
  const noticeCount = await prisma.notification.count({
    where: { recipientId: { in: [userA.id, userB.id] }, key: { startsWith: 'redemption-success:' } },
  })
  assert.equal(noticeCount, 1)
  const notice = await prisma.notification.findFirstOrThrow({
    where: { recipientId: { in: [userA.id, userB.id] }, key: { startsWith: 'redemption-success:' } },
  })
  assert.equal(notice.isRead, false)
  const winning = await prisma.redemptionRecord.findUniqueOrThrow({ where: { codeId: codeRow.id } })
  const ledger = await prisma.pointLog.findUniqueOrThrow({ where: { businessKey: `redemption:${winning.id}` } })
  assert.equal(ledger.userId, winning.userId)
  assert.equal(ledger.points, 10)
  assert.equal(notice.recipientId, winning.userId)
  assert.equal(notice.key, `redemption-success:${winning.id}`)
  const feeLink = `/registration-fee?notice=reward&record=${ledger.id}`
  assert.equal(notice.link, feeLink)

  const links = new Map<string, string | null>([[notice.id, feeLink]])
  const round = 'cmwumwygr09davbqc8liceuwx'
  const plain = `/shun-master?record=${round}&side=in`
  const letter = plain + '&letter=1'
  const codeHistory = '/material-redemptions/me?tab=codes#history'
  for (const [key, stored, expected] of [
    [`shun:${round}:taken-letter`, letter, letter],
    [`shun:${round}:taken`, plain, plain],
    ['redemption-success:badge-only-qa', codeHistory, codeHistory], // no fee ledger
    ['qa:external', 'https://outside.example/shun-master', null],
  ] as const) {
    const row = await prisma.notification.create({data:{recipientId:winning.userId,type:'SYSTEM',title:'QA',key,link:stored},select:{id:true}})
    links.set(row.id, expected)
  }
  const { listUnifiedNotificationsPage } = await import('../lib/notifications')
  const page = await listUnifiedNotificationsPage(winning.userId)
  for (const [id, expected] of links) {
    const row = page.items.find(item => item.id === id && item.source === 'personal')
    assert.ok(row, 'fixture notification is present in the real notification feed')
    assert.equal(row.link, expected)
    assert.equal(row.targetUrl, expected)
  }
})

test('同一用户不同兑换码并发：仅一次成功，唯一键保护生效', { skip }, async () => {
  const { campaign, codes } = await createCampaign(2)
  const user = await createUser('qa-c')
  const results = await Promise.allSettled([
    service.redeemCode(user.id, codes[0]),
    service.redeemCode(user.id, codes[1]),
  ])
  const fulfilled = results.filter((result) => result.status === 'fulfilled')
  assert.equal(fulfilled.length, 1)
  const rejected = results.filter((result) => result.status === 'rejected') as PromiseRejectedResult[]
  assert.equal(rejected.length, 1)
  assert.ok(['ALREADY_PARTICIPATED', 'CODE_USED'].includes((rejected[0].reason as { code?: string }).code || ''))

  const records = await prisma.redemptionRecord.count({ where: { campaignId: campaign.id, userId: user.id } })
  assert.equal(records, 1)
  const logs = await prisma.pointLog.count({ where: { userId: user.id } })
  assert.equal(logs, 1)
  const badges = await prisma.userBadge.count({ where: { userId: user.id, badgeId } })
  assert.ok(badges <= 1)
  const notices = await prisma.notification.count({ where: { recipientId: user.id, key: { startsWith: 'redemption-success:' } } })
  assert.equal(notices, 1)
})

test('不同用户不同兑换码：均成功并各自获得奖品', { skip }, async () => {
  const { campaign, codes } = await createCampaign(2)
  const userA = await createUser('qa-d')
  const userB = await createUser('qa-e')
  const [first, second] = await Promise.all([
    service.redeemCode(userA.id, codes[0]),
    service.redeemCode(userB.id, codes[1]),
  ])
  assert.equal(first.record.status, 'GRANTED')
  assert.equal(second.record.status, 'GRANTED')
  assert.equal(await prisma.redemptionRecord.count({ where: { campaignId: campaign.id } }), 2)
  assert.equal(await prisma.pointLog.count({ where: { userId: { in: [userA.id, userB.id] } } }), 2)
  const pointRows = await prisma.pointLog.findMany({ where: { userId: { in: [userA.id, userB.id] } }, select: { businessKey: true, points: true } })
  assert.deepEqual(pointRows.map((row) => row.points).sort((a, b) => a - b), [10, 10])
  assert.ok(pointRows.every((row) => Boolean(row.businessKey?.startsWith('redemption:'))))
  const refreshed = await prisma.user.findMany({ where: { id: { in: [userA.id, userB.id] } }, select: { points: true } })
  assert.deepEqual(refreshed.map((row) => row.points).sort((a, b) => a - b), [10, 10])
  const notices = await prisma.notification.findMany({
    where: { recipientId: { in: [userA.id, userB.id] }, key: { startsWith: 'redemption-success:' } },
    select: { recipientId: true, key: true, content: true, isRead: true },
  })
  assert.equal(notices.length, 2)
  assert.equal(new Set(notices.map((item) => item.key)).size, 2)
  assert.ok(notices.every((item) => item.isRead === false && item.content?.includes('恭喜你成功兑换')))
})

test('批量生成：安全随机、批次审计、奖品快照不随活动编辑变化', { skip }, async () => {
  const admin = await createUser('qa-admin')
  const campaign = await service.createRedemptionCampaign(admin.id, {
    name: `QA 生成活动 ${suffix()}`,
    description: '生成与快照测试',
    status: 'ACTIVE',
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    rewardType: 'BADGE_AND_POINTS',
    badgeId,
    pointsAmount: 10,
  })
  createdCampaignIds.push(campaign.id)

  const batch = await service.generateRedemptionCodes(admin.id, campaign.id, 20, '首批')
  assert.equal(batch.quantity, 20)
  const codes = await prisma.redemptionCode.findMany({ where: { campaignId: campaign.id, batchId: batch.batchId } })
  assert.equal(codes.length, 20)
  assert.equal(new Set(codes.map((code) => code.code)).size, 20)
  assert.ok(codes.every((code) => /^ECFC-[A-HJ-NP-Z2-9]{8}$/.test(code.code)))
  assert.ok(codes.every((code) => code.remark === '首批'))
  const audit = await prisma.adminAction.count({ where: { targetType: 'REDEMPTION_CODE_BATCH', targetId: batch.batchId } })
  assert.equal(audit, 1)
  const snapshot = codes[0].rewardSnapshot as { pointsAmount?: number }
  assert.equal(snapshot.pointsAmount, 10)

  await service.updateRedemptionCampaign(admin.id, campaign.id, { pointsAmount: 99 })
  const second = await service.generateRedemptionCodes(admin.id, campaign.id, 5)
  const oldCode = await prisma.redemptionCode.findUniqueOrThrow({ where: { id: codes[0].id } })
  const newCode = await prisma.redemptionCode.findFirstOrThrow({ where: { campaignId: campaign.id, batchId: second.batchId } })
  assert.equal((oldCode.rewardSnapshot as { pointsAmount?: number }).pointsAmount, 10)
  assert.equal((newCode.rewardSnapshot as { pointsAmount?: number }).pointsAmount, 99)
})


test('历史补发：dry-run 不写入，apply 幂等且不重复发奖', { skip }, async () => {
  const admin = await createUser('qa-backfill-admin')
  const { campaign, codes } = await createCampaign(1)
  const user = await createUser('qa-backfill')
  const redeemed = await service.redeemCode(user.id, codes[0])
  const key = notifications.redemptionNotificationKey(redeemed.record.id)
  await prisma.notification.deleteMany({ where: { recipientId: user.id, key } })

  const [recordBefore, codeBefore, badgeBefore, pointsBefore] = await Promise.all([
    prisma.redemptionRecord.findUniqueOrThrow({ where: { id: redeemed.record.id } }),
    prisma.redemptionCode.findUniqueOrThrow({ where: { code: codes[0] } }),
    prisma.userBadge.count({ where: { userId: user.id, badgeId } }),
    prisma.pointLog.count({ where: { userId: user.id } }),
  ])

  const dry = await notifications.backfillRedemptionNotifications({ apply: false, operatorId: admin.id })
  assert.equal(dry.applied, false)
  assert.ok(dry.pending >= 1)
  assert.equal(dry.sent, 0)
  assert.equal(await prisma.notification.count({ where: { recipientId: user.id, key } }), 0)

  const first = await notifications.backfillRedemptionNotifications({ apply: true, operatorId: admin.id })
  assert.ok(first.sent >= 1)
  const second = await notifications.backfillRedemptionNotifications({ apply: true, operatorId: admin.id })
  assert.equal(second.sent, 0)

  const [notices, recordAfter, codeAfter, badgeAfter, pointsAfter] = await Promise.all([
    prisma.notification.findMany({ where: { recipientId: user.id, key } }),
    prisma.redemptionRecord.findUniqueOrThrow({ where: { id: redeemed.record.id } }),
    prisma.redemptionCode.findUniqueOrThrow({ where: { code: codes[0] } }),
    prisma.userBadge.count({ where: { userId: user.id, badgeId } }),
    prisma.pointLog.count({ where: { userId: user.id } }),
  ])
  assert.equal(notices.length, 1)
  assert.equal(notices[0].isRead, false)
  assert.match(notices[0].content || '', new RegExp(`恭喜你成功兑换「${campaign.name}」`))
  assert.equal(recordAfter.completedAt?.toISOString(), recordBefore.completedAt?.toISOString())
  assert.equal(recordAfter.updatedAt.toISOString(), recordBefore.updatedAt.toISOString())
  assert.equal(codeAfter.redeemedAt?.toISOString(), codeBefore.redeemedAt?.toISOString())
  assert.equal(codeAfter.status, 'REDEEMED')
  assert.equal(badgeAfter, badgeBefore)
  assert.equal(pointsAfter, pointsBefore)
})

test('V1.2 情况 A：无兑换码、无兑换记录的活动可物理删除', { skip }, async () => {
  const campaign = await prisma.redemptionCampaign.create({
    data: {
      name: `QA V1.2 空活动 ${suffix()}`,
      status: 'DRAFT',
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 3_600_000),
      rewardType: 'POINTS',
      pointsAmount: 10,
      createdById: 'qa-admin',
    },
  })
  const result = await service.deleteOrArchiveRedemptionCampaign(qaOpsAdminId, campaign.id)
  assert.equal(result.outcome, 'deleted')
  assert.equal(result.reason, 'NO_ACTIVITY')
  assert.equal(await prisma.redemptionCampaign.count({ where: { id: campaign.id } }), 0)
})

test('V1.2 情况 B：只有未兑换码的活动归档，兑换码完整保留且不可再兑换', { skip }, async () => {
  const { campaign, codes } = await createCampaign(3)
  const user = await createUser('qa-v12-archive')
  const before = await prisma.redemptionCode.findMany({ where: { campaignId: campaign.id } })
  const snapshotsBefore = before.map((code) => JSON.stringify(code.rewardSnapshot)).sort()

  const result = await service.deleteOrArchiveRedemptionCampaign(qaOpsAdminId, campaign.id)
  assert.equal(result.outcome, 'archived')
  assert.equal(result.reason, 'HAS_CODES')
  assert.equal(result.codes, 3)
  assert.equal(result.records, 0)

  const archived = await prisma.redemptionCampaign.findUniqueOrThrow({ where: { id: campaign.id } })
  assert.equal(archived.status, 'ARCHIVED')
  const after = await prisma.redemptionCode.findMany({ where: { campaignId: campaign.id } })
  assert.equal(after.length, 3)
  assert.deepEqual(after.map((code) => JSON.stringify(code.rewardSnapshot)).sort(), snapshotsBefore)
  assert.equal(after.filter((code) => code.status === 'UNUSED').length, 3)
  await assert.rejects(() => service.redeemCode(user.id, codes[0]), /活动已归档/)
})

test('V1.2 情况 C：有兑换记录的活动归档，历史记录与奖励账务完整保留', { skip }, async () => {
  const { campaign, codes } = await createCampaign(2)
  const user = await createUser('qa-v12-record')
  const redeemed = await service.redeemCode(user.id, codes[0])
  const recordBefore = await prisma.redemptionRecord.findUniqueOrThrow({ where: { id: redeemed.record.id } })
  const codeBefore = await prisma.redemptionCode.findUniqueOrThrow({ where: { code: codes[0] } })
  const badgeBefore = await prisma.userBadge.count({ where: { userId: user.id, badgeId } })
  const pointsBefore = await prisma.pointLog.count({ where: { userId: user.id } })

  const result = await service.deleteOrArchiveRedemptionCampaign(qaOpsAdminId, campaign.id)
  assert.equal(result.outcome, 'archived')
  assert.equal(result.reason, 'HAS_RECORDS')
  assert.ok(result.records >= 1)

  const archived = await prisma.redemptionCampaign.findUniqueOrThrow({ where: { id: campaign.id } })
  assert.equal(archived.status, 'ARCHIVED')
  const [recordAfter, codeAfter, badgeAfter, pointsAfter, codeCount, recordCount] = await Promise.all([
    prisma.redemptionRecord.findUniqueOrThrow({ where: { id: redeemed.record.id } }),
    prisma.redemptionCode.findUniqueOrThrow({ where: { code: codes[0] } }),
    prisma.userBadge.count({ where: { userId: user.id, badgeId } }),
    prisma.pointLog.count({ where: { userId: user.id } }),
    prisma.redemptionCode.count({ where: { campaignId: campaign.id } }),
    prisma.redemptionRecord.count({ where: { campaignId: campaign.id } }),
  ])
  assert.equal(codeCount, 2)
  assert.ok(recordCount >= 1)
  assert.equal(recordAfter.completedAt?.toISOString(), recordBefore.completedAt?.toISOString())
  assert.equal(codeAfter.redeemedAt?.toISOString(), codeBefore.redeemedAt?.toISOString())
  assert.equal(codeAfter.status, 'REDEEMED')
  assert.equal(badgeAfter, badgeBefore)
  assert.equal(pointsAfter, pointsBefore)
  await assert.rejects(() => service.redeemCode(user.id, codes[1]), /活动已归档/)
  await assert.rejects(
    () => service.updateRedemptionCampaign(qaOpsAdminId, campaign.id, { name: '尝试恢复', status: 'ACTIVE' }),
    /已归档活动不能恢复/,
  )
})

test('V1.2 归档活动默认不出现在列表，includeArchived 时可查询', { skip }, async () => {
  const { campaign } = await createCampaign(1)
  await service.deleteOrArchiveRedemptionCampaign(qaOpsAdminId, campaign.id)
  const normal = await service.listRedemptionCampaigns()
  assert.equal(normal.some((item) => item.id === campaign.id), false)
  const withArchived = await service.listRedemptionCampaigns({ includeArchived: true })
  assert.equal(withArchived.some((item) => item.id === campaign.id && item.status === 'ARCHIVED'), true)
})

test('V1.2 并发删除与生成：归档不删除兑换码，归档后生成被拒绝', { skip }, async () => {
  const { campaign } = await createCampaign(2)
  const [first, second] = await Promise.allSettled([
    service.deleteOrArchiveRedemptionCampaign(qaOpsAdminId, campaign.id),
    service.generateRedemptionCodes(qaOpsAdminId, campaign.id, 5, '并发测试'),
  ])
  assert.equal(first.status, 'fulfilled', '归档操作必须成功')
  assert.equal((first as PromiseFulfilledResult<{ outcome: string }>).value.outcome, 'archived')

  const final = await prisma.redemptionCampaign.findUniqueOrThrow({ where: { id: campaign.id } })
  assert.equal(final.status, 'ARCHIVED')
  const codeCount = await prisma.redemptionCode.count({ where: { campaignId: campaign.id } })

  // 竞态有两种合法结果：
  // 1) 归档先完成 -> 生成被拒（CAMPAIGN_ARCHIVED）-> 仍为初始 2 个码；
  // 2) 生成先完成 -> 新批次 5 个码已落库 -> 归档保留全部 7 个码。
  // 无论哪种，归档都绝不删除任何已有兑换码。
  if (second.status === 'rejected') {
    assert.equal(codeCount, 2, '归档先完成时生成应被拒绝且不新增兑换码')
  } else {
    assert.ok(codeCount >= 2, '生成先完成时归档必须保留全部已生成兑换码')
  }

  // 归档后再次生成必须被拒绝
  await assert.rejects(
    () => service.generateRedemptionCodes(qaOpsAdminId, campaign.id, 1, '归档后'),
    /已归档活动不能继续生成兑换码/,
  )
})

test('official frame code uses frozen validity and grants once under concurrent redemption', { skip }, async () => {
  const recipient = await createUser('qa-official-frame-code')
  const frame = await prisma.avatarFrame.create({ data: {
    name: 'QA official code ' + suffix(), imageUrl: '/qa-avatar-frame.png',
    defaultValidityType: 'DAYS', defaultValidityDays: 7,
    officialOffer: { rotation: 'ALL', mode: 'REDEMPTION_CODE', visible: false, enabled: true, eligibility: {}, claims: {}, conditions: [] },
  } })
  try {
    const campaign = await service.createRedemptionCampaign(qaOpsAdminId, {
      name: 'QA official frame rewards', status: 'ACTIVE',
      startsAt: new Date(Date.now() - 60000), endsAt: new Date(Date.now() + 600000),
      rewardType: 'AVATAR_FRAME', avatarFrameId: frame.id,
    })
    createdCampaignIds.push(campaign.id)
    await service.generateRedemptionCodes(qaOpsAdminId, campaign.id, 2)
    const codes = await prisma.redemptionCode.findMany({ where: { campaignId: campaign.id }, orderBy: { id: 'asc' } })
    assert.equal(codes.length, 2)
    await prisma.avatarFrame.update({ where: { id: frame.id }, data: { defaultValidityDays: 30 } })
    const outcomes = await Promise.allSettled(Array.from({ length: 5 }, () => service.redeemCode(recipient.id, codes[0].code)))
    assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1)
    const holdings = await prisma.userAvatarFrame.findMany({ where: { userId: recipient.id, avatarFrameId: frame.id } })
    assert.equal(holdings.length, 1)
    assert.equal(holdings[0].sourceType, 'REDEMPTION_CODE')
    assert.equal(holdings[0].expiresAt?.getTime(), holdings[0].grantedAt.getTime() + 7 * 86400000)
    const record = await prisma.redemptionRecord.findFirstOrThrow({ where: { campaignId: campaign.id, userId: recipient.id } })
    assert.equal(record.pointsAmount, 0)
    assert.equal(await prisma.notification.count({ where: { recipientId: recipient.id, key: 'redemption-success:' + record.id } }), 1)

    const other = await createUser('qa-inactive-frame-code')
    await prisma.avatarFrame.update({ where: { id: frame.id }, data: { status: 'DISABLED' } })
    await assert.rejects(service.redeemCode(other.id, codes[1].code), { code: 'PRIZE_UNAVAILABLE' })
    assert.equal((await prisma.redemptionCode.findUniqueOrThrow({ where: { id: codes[1].id } })).status, 'UNUSED')
  } finally {
    await prisma.userAvatarFrame.deleteMany({ where: { avatarFrameId: frame.id } })
    await prisma.avatarFrame.delete({ where: { id: frame.id } })
  }
})
