import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { PrismaClient } from '@prisma/client'

const QA_URL = process.env.REDEMPTION_QA_DATABASE_URL || ''
const skip = !QA_URL
if (QA_URL) process.env.DATABASE_URL = QA_URL

const prisma = new PrismaClient(QA_URL ? { datasources: { db: { url: QA_URL } } } : undefined)
let service: typeof import('../lib/redemption-center')
let badgeId = ''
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
