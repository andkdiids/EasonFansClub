import assert from 'node:assert/strict'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { before, beforeEach, test } from 'node:test'
import { Prisma } from '@prisma/client'
import { buildXlsx } from '../lib/xlsx-lite'

const root = process.cwd()
const read = (relative: string) => readFileSync(join(root, relative), 'utf8')

test('兑换码格式：安全随机、唯一、排除易混淆字符', () => {
  const codes = new Set<string>()
  for (let index = 0; index < 2000; index += 1) {
    const code = service.generateRedemptionCode()
    assert.match(code, /^ECFC-[A-HJ-NP-Z2-9]{8}$/)
    assert.ok(!/[O0I1]/.test(code.slice(5)), code)
    codes.add(code)
  }
  assert.equal(codes.size, 2000)
  assert.ok(!service.REDEMPTION_CODE_ALPHABET.includes('O'))
  assert.ok(!service.REDEMPTION_CODE_ALPHABET.includes('0'))
  assert.ok(!service.REDEMPTION_CODE_ALPHABET.includes('I'))
  assert.ok(!service.REDEMPTION_CODE_ALPHABET.includes('1'))
})

test('兑换码归一化与脱敏', () => {
  assert.equal(service.normalizeRedemptionCode('  ecfc-abcd2345 '), 'ECFC-ABCD2345')
  assert.equal(service.isValidRedemptionCode('ECFC-ABCD2345'), true)
  assert.equal(service.isValidRedemptionCode('ECFC-ABCD234'), false)
  assert.equal(service.isValidRedemptionCode('ECFC-ABCD0234'), false)
  assert.equal(service.isValidRedemptionCode('XCFC-ABCD2345'), false)
  assert.equal(service.maskRedemptionCode('ECFC-ABCD2345'), 'ECFC-ABCD****')
})

function unzip(buffer: Buffer) {
  const entries = new Map<string, string>()
  let offset = 0
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8)
    const compressedSize = buffer.readUInt32LE(offset + 18)
    const nameLength = buffer.readUInt16LE(offset + 26)
    const extraLength = buffer.readUInt16LE(offset + 28)
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8')
    const dataStart = offset + 30 + nameLength + extraLength
    const data = buffer.subarray(dataStart, dataStart + compressedSize)
    entries.set(name, (method === 8 ? inflateRawSync(data) : data).toString('utf8'))
    offset = dataStart + compressedSize
  }
  return entries
}

test('XLSX 导出是标准包并包含全部字段与值', () => {
  const buffer = buildXlsx('兑换码', [
    ['兑换码', '活动名称', '奖品描述', '状态', '创建时间', '兑换时间', '兑换用户 UID', '备注'],
    ['ECFC-ABCD2345', '测试活动', '勋章「测试」+ 10 挂号费', '已兑换', '2026/12/02 10:00:00', '2026/12/02 10:05:00', 1, '备注 & <特殊>'],
  ])
  assert.equal(buffer.readUInt32LE(0), 0x04034b50)
  assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054b50)
  const entries = unzip(buffer)
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) {
    assert.ok(entries.has(name), `缺少 ${name}`)
  }
  const sheet = entries.get('xl/worksheets/sheet1.xml') || ''
  for (const value of ['兑换码', 'ECFC-ABCD2345', '测试活动', '已兑换', '备注 &amp; &lt;特殊&gt;']) {
    assert.ok(sheet.includes(value), `工作表缺少 ${value}`)
  }
  assert.ok(sheet.includes('<v>1</v>'), '数字单元格必须是数值')
  assert.match(entries.get('xl/workbook.xml') || '', /name="兑换码"/)
})

test('数据库约束与事务保护写入 schema 和 migration', () => {
  const schema = read('prisma/schema.prisma')
  const migration = read('prisma/migrations/20261202180000_add_redemption_center/migration.sql')
  for (const fragment of [
    /model RedemptionCampaign\s*\{/,
    /model RedemptionCode\s*\{/,
    /model RedemptionRecord\s*\{/,
    /codeId\s+String\s+@unique/,
    /@@unique\(\[campaignId, userId\]\)/,
    /idempotencyKey\s+String\s+@unique/,
  ]) {
    assert.match(schema, fragment)
  }
  assert.match(migration, /UNIQUE INDEX `RedemptionRecord_codeId_key`\(`codeId`\)/)
  assert.match(migration, /UNIQUE INDEX `RedemptionRecord_campaignId_userId_key`\(`campaignId`, `userId`\)/)
  assert.match(migration, /UNIQUE INDEX `RedemptionCode_code_key`\(`code`\)/)
  const service = read('lib/redemption-center.ts')
  assert.match(service, /\$transaction\(/)
  assert.match(service, /where: \{ id: record\.id, status: 'UNUSED' \}/)
  assert.match(service, /if \(claimed\.count !== 1\)/)
  assert.match(service, /businessKey: pointsBusinessKey/)
  assert.match(service, /sourceType: 'REDEMPTION_CODE'/)
})

test('后台接口全部使用兑换码管理权限，列表默认脱敏', () => {
  for (const file of [
    'app/api/admin/redemption-codes/route.ts',
    'app/api/admin/redemption-codes/[campaignId]/route.ts',
    'app/api/admin/redemption-codes/[campaignId]/generate/route.ts',
    'app/api/admin/redemption-codes/[campaignId]/codes/route.ts',
    'app/api/admin/redemption-codes/[campaignId]/records/route.ts',
    'app/api/admin/redemption-codes/[campaignId]/export/route.ts',
    'app/api/admin/redemption-codes/badges/route.ts',
  ]) {
    assert.match(read(file), /requireAdmin\('redemption_code_manage'\)/, file)
  }
  const codesRoute = read('app/api/admin/redemption-codes/[campaignId]/codes/route.ts')
  assert.match(codesRoute, /reveal: searchParams\.get\('reveal'\) === '1'/)
  const list = read('lib/redemption-center.ts')
  assert.match(list, /code: options\.reveal \? code\.code : maskRedemptionCode\(code\.code\)/)
  assert.match(read('app/api/redemption-codes/redeem/route.ts'), /requireRequestUser/)
  assert.match(read('app/api/redemption-codes/me/route.ts'), /requireRequestUser/)
  assert.match(read('app/admin/redemption-codes/page.tsx'), /requireAdminPage\('\/admin\/redemption-codes', 'redemption_code_manage'\)/)
  assert.match(read('lib/admin-permission-config.ts'), /redemption_code_manage/)
  assert.match(read('lib/admin-navigation.ts'), /\/admin\/redemption-codes/)
  assert.match(read('app/material-redemptions/redeem/page.tsx'), /redirect\('\/login/)
})

type CodeFixture = {
  id: string
  code: string
  campaignId: string
  status: 'UNUSED' | 'REDEEMED' | 'DISABLED'
  rewardSnapshot: Record<string, unknown>
  campaign: { id: string; name: string; status: string; startsAt: Date; endsAt: Date }
}

let codeFixture: CodeFixture
let existingRecord: { id: string } | null
let badgeExists: boolean
let updateCount: number
let grantedInputs: Array<Record<string, unknown>>
let awardedInputs: Array<Record<string, unknown>>
let createError: Error | null

const originalLoad = (Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown })._load
let service: typeof import('../lib/redemption-center')

const txFixture = {
  redemptionCode: {
    findUnique: async () => codeFixture,
    updateMany: async () => ({ count: updateCount }),
  },
  redemptionRecord: {
    findUnique: async () => existingRecord,
    create: async () => {
      if (createError) throw createError
      return { id: 'record-1' }
    },
    update: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'record-1', ...data }),
  },
  badge: {
    findFirst: async () => badgeExists ? { id: 'badge-1' } : null,
  },
}

const prismaFixture = {
  $transaction: async (callback: (tx: unknown) => unknown) => callback(txFixture),
}

class FakeBadgeServiceError extends Error {}

function resetFixtures(now = Date.now()) {
  existingRecord = null
  badgeExists = true
  updateCount = 1
  grantedInputs = []
  awardedInputs = []
  createError = null
  codeFixture = {
    id: 'code-1',
    code: 'ECFC-ABCD2345',
    campaignId: 'campaign-1',
    status: 'UNUSED',
    rewardSnapshot: {
      type: 'BADGE_AND_POINTS',
      badgeId: 'badge-1',
      badgeName: '测试勋章',
      badgeIconUrl: null,
      pointsAmount: 10,
    },
    campaign: {
      id: 'campaign-1',
      name: '测试活动',
      status: 'ACTIVE',
      startsAt: new Date(now - 60_000),
      endsAt: new Date(now + 60_000),
    },
  }
}

beforeEach(() => { resetFixtures() })

before(async () => {
  (Module as unknown as { _load: typeof originalLoad })._load = function (request, parent, isMain) {
    if (request === '@/lib/prisma') return { prisma: prismaFixture }
    if (request === '@/lib/badge-service') {
      return {
        BadgeServiceError: FakeBadgeServiceError,
        grantBadgeWithTransaction: async (_tx: unknown, input: Record<string, unknown>) => {
          grantedInputs.push(input)
          return { created: true, recordId: 'ub-1', userId: 'user-1', badgeId: 'badge-1', badgeName: '测试勋章' }
        },
      }
    }
    if (request === '@/lib/registration-fee') {
      return {
        awardRegistrationFee: async (_tx: unknown, input: Record<string, unknown>) => {
          awardedInputs.push(input)
          return { awardedAmount: 10, totalPoints: 110, duplicate: false, dateKey: '2026-12-02' }
        },
      }
    }
    if (request === '@/lib/admin-audit') return { createAdminActionAudit: async () => ({ id: 'audit-1' }) }
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    service = await import('../lib/redemption-center')
  } finally {
    (Module as unknown as { _load: typeof originalLoad })._load = originalLoad
  }
})

test('兑换事务：勋章与挂号费同时发放后记录才成功', async () => {
  const result = await service.redeemCode('user-1', ' ecfc-abcd2345 ')
  assert.equal(result.record.status, 'GRANTED')
  assert.equal(result.badgeGranted, true)
  assert.equal(result.pointsAwarded, 10)
  assert.equal(result.code, 'ECFC-ABCD****')
  assert.equal(grantedInputs[0].sourceType, 'REDEMPTION_CODE')
  assert.equal(grantedInputs[0].sourceId, 'record-1')
  assert.equal(grantedInputs[0].grantKey, 'redemption:record-1')
  assert.equal(awardedInputs[0].businessKey, 'redemption:record-1')
  assert.equal(awardedInputs[0].action, 'USER_REWARD')
  assert.deepEqual(result.messages, ['已发放勋章「测试勋章」', '已发放挂号费 10'])
})

test('兑换失败分类：已使用、已参与、暂停、未开始、结束、奖品不可用、格式错误', async () => {
  const expectCode = async (code: string, expected: string) => {
    await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), (error: unknown) => {
      assert.equal((error as { code?: string }).code, expected)
      return true
    })
    assert.equal(code.startsWith('ECFC-'), true)
  }

  codeFixture.status = 'REDEEMED'
  await expectCode('ECFC-ABCD2345', 'CODE_USED')

  resetFixtures()
  existingRecord = { id: 'previous' }
  await expectCode('ECFC-ABCD2345', 'ALREADY_PARTICIPATED')

  resetFixtures()
  codeFixture.campaign.status = 'PAUSED'
  await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), /活动已暂停/)

  resetFixtures()
  codeFixture.campaign.startsAt = new Date(Date.now() + 60_000)
  await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), /活动尚未开始/)

  resetFixtures()
  codeFixture.campaign.endsAt = new Date(Date.now() - 60_000)
  await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), /活动已结束/)

  resetFixtures()
  badgeExists = false
  await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), /奖品暂不可领取/)

  resetFixtures()
  await assert.rejects(() => service.redeemCode('user-1', 'NOT-A-CODE'), /兑换码格式不正确/)
})

test('并发兜底：原子更新失败或唯一键冲突只允许一次成功', async () => {
  updateCount = 0
  await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), /兑换码已使用/)

  resetFixtures()
  createError = new Prisma.PrismaClientKnownRequestError('unique', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: ['campaignId', 'userId'] },
  })
  await assert.rejects(() => service.redeemCode('user-1', 'ECFC-ABCD2345'), /你已经参与过该活动/)
})
