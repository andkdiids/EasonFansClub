import { shunPackWeek, type ShunPackQuota } from './shun-pack-week'
import { canBuyShunPack } from './shun-pack-runtime'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { consumeRegistrationFee } from './registration-fee'
import { lockShunItemUsers } from './shun-item-inventory'
import { shunDay } from './shun-master-rules'
import { DEFAULT_SHUN_PACK, SHUN_PACK_CATALOG, SHUN_PACK_CODES, drawShunPack, isValidShunPackConfig,
  type ShunPackConfig } from './shun-pack-rules'

const PACK_SETTING_KEY = 'shun-item-pack-v1'
const REQUEST_PATTERN = /^[a-zA-Z0-9_-]{16,64}$/
const REVISION_PATTERN = /^[a-f0-9]{64}$/
const purchaseView = { id: true, price: true, total: true, configRevision: true, awards: true, createdAt: true } as const

export class ShunPackPurchaseError extends Error {
  constructor(readonly code: 'INVALID_REQUEST' | 'UNAVAILABLE' | 'OFFER_CHANGED' | 'INSUFFICIENT' | 'WEEKLY_LIMIT', readonly quota?: ShunPackQuota) {
    super(code)
  }
}

function packFeatureEnabled() {
  return canBuyShunPack()
}

function canonicalConfig(config: ShunPackConfig) {
  return {
    name: config.name.trim(), price: config.price, enabled: config.enabled, total: config.total,
    randomCount: config.randomCount,
    weeklyLimit: config.weeklyLimit ?? DEFAULT_SHUN_PACK.weeklyLimit,
    guaranteed: Object.fromEntries(SHUN_PACK_CODES.map((key) => [key, config.guaranteed[key] ?? 0])),
    weights: Object.fromEntries(SHUN_PACK_CODES.map((key) => [key, config.weights[key]])),
  }
}

function configRevision(snapshot: ReturnType<typeof canonicalConfig>) {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
}

function parseConfig(value: string | undefined): ShunPackConfig {
  if (value !== undefined) {
    const parsed: unknown = JSON.parse(value)
    if (isValidShunPackConfig(parsed)) return parsed
  }
  return DEFAULT_SHUN_PACK
}

async function readPackQuota(tx: Pick<Prisma.TransactionClient, 'shunItemPackPurchase'>, userId: string,
  weeklyLimit: number, now: Date, alreadyCounted?: number): Promise<ShunPackQuota> {
  const { weekKey, start, end } = shunPackWeek(now)
  const purchased = alreadyCounted ?? await tx.shunItemPackPurchase.count({
    where: { userId, createdAt: { gte: start, lt: end } },
  })
  return { weekKey, weeklyLimit, purchased, remaining: Math.max(0, weeklyLimit - purchased) }
}

export async function getShunPackOffer(userId: string, now = new Date()) {
  if (!packFeatureEnabled()) return null
  const row = await prisma.siteSetting.findUnique({ where: { key: PACK_SETTING_KEY }, select: { value: true } })
  const config = parseConfig(row?.value)
  if (!config.enabled) return null
  const snapshot = canonicalConfig(config)
  const quota = await readPackQuota(prisma, userId, snapshot.weeklyLimit, now)
  return { name: snapshot.name, price: snapshot.price, total: snapshot.total, revision: configRevision(snapshot), quota }
}

export async function listShunPackReceipts(userId: string, cursor?: string, limit = 20) {
  const size = Math.min(40, Math.max(1, Number.isInteger(limit) ? limit : 20))
  if (!packFeatureEnabled()) return { receipts: [], nextCursor: null }
  const boundary = cursor?.match(/^(\d{1,13})_([a-z0-9]{20,64})$/)
  if (cursor !== undefined && !boundary) throw new ShunPackPurchaseError('INVALID_REQUEST')
  const where: Prisma.ShunItemPackPurchaseWhereInput = { userId }
  if (boundary) {
    const at = new Date(Number(boundary[1]))
    where.OR = [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: boundary[2] } }]
  }
  const page = await prisma.shunItemPackPurchase.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: size + 1,
    select: { id: true, price: true, total: true, awards: true, createdAt: true },
  })
  const receipts = page.slice(0, size)
  const last = receipts[receipts.length - 1]
  return { receipts, nextCursor: page.length > size ? last.createdAt.getTime() + '_' + last.id : null }
}

export async function purchaseShunPack(userId: string, requestKey: string, expectedRevision: string, clock: () => Date = () => new Date()) {
  if (!REQUEST_PATTERN.test(requestKey) || !REVISION_PATTERN.test(expectedRevision)) {
    throw new ShunPackPurchaseError('INVALID_REQUEST')
  }
  if (!packFeatureEnabled()) throw new ShunPackPurchaseError('UNAVAILABLE')

  return prisma.$transaction(async (tx) => {
    // The same user lock serializes this with all existing Shun item writes.
    // Check idempotency inside this lock and before price or stock changes.
    await lockShunItemUsers(tx, [userId])
    const prior = await tx.shunItemPackPurchase.findUnique({
      where: { userId_requestKey: { userId, requestKey } }, select: purchaseView,
    })
    const lockedOffer = await tx.$queryRaw<Array<{ value: string }>>`
      SELECT value FROM SiteSetting WHERE \`key\` = ${PACK_SETTING_KEY} FOR SHARE`
    const config = parseConfig(lockedOffer[0]?.value)
    const snapshot = canonicalConfig(config)
    const now = clock()
    if (prior) {
      if (prior.configRevision !== expectedRevision) throw new ShunPackPurchaseError('OFFER_CHANGED')
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true } })
      const inventory = await tx.shunItemInventory.findMany({ where: { userId }, select: { code: true, available: true, pending: true } })
      const quota = await readPackQuota(tx, userId, snapshot.weeklyLimit, now)
      return { ...prior, balance: user.points, inventory, quota, replayed: true }
    }
    if (!config.enabled) throw new ShunPackPurchaseError('UNAVAILABLE')
    if (configRevision(snapshot) !== expectedRevision) throw new ShunPackPurchaseError('OFFER_CHANGED')
    const catalogVersion = await tx.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, select: { version: true, enabled: true } })
    if (!catalogVersion?.enabled) throw new ShunPackPurchaseError('UNAVAILABLE')
    const quota = await readPackQuota(tx, userId, snapshot.weeklyLimit, now)
    if (quota.remaining === 0) throw new ShunPackPurchaseError('WEEKLY_LIMIT', quota)
    const purchaseId = createHash('sha256').update(JSON.stringify([userId, requestKey])).digest('hex')
    const debit = await consumeRegistrationFee(tx, {
      userId, amount: config.price, action: 'SHUN_ITEM_PACK_PURCHASE', reason: snapshot.name,
      businessKey: 'shun-pack:' + purchaseId, now,
    }).catch((error: unknown) => {
      if (error instanceof RangeError && error.message === 'REGISTRATION_FEE_INSUFFICIENT') {
        throw new ShunPackPurchaseError('INSUFFICIENT')
      }
      throw error
    })
    // A ledger entry with no committed purchase is impossible in the normal
    // transaction; fail closed rather than credit stock during reconciliation.
    if (debit.duplicate) throw new Error('SHUN_PACK_RECEIPT_MISSING')
    const awards = drawShunPack(config)
    const values = awards.map(({ code, quantity }) => Prisma.sql`(${userId}, ${code}, ${quantity}, 0)`)
    await tx.$executeRaw`
      INSERT INTO ShunItemInventory (userId, code, available, pending)
      VALUES ${Prisma.join(values)}
      ON DUPLICATE KEY UPDATE available = ShunItemInventory.available + VALUES(available)`
    const day = shunDay(now)
    await tx.shunItemEntry.createMany({
      data: awards.map(({ code, quantity }) => ({
        userId, code, type: 'PACK_AWARD', requestKey: 'pack:' + purchaseId + ':' + code,
        availableDelta: quantity, pendingDelta: 0, configVersion: catalogVersion.version, day, createdAt: now,
      })),
    })
    const purchased = await tx.shunItemPackPurchase.create({
      data: {
        userId, requestKey, price: config.price, total: config.total, configRevision: expectedRevision,
        configSnapshot: snapshot,
        awards: awards.map(({ code, quantity }) => ({
          code, quantity, name: SHUN_PACK_CATALOG[code].name, rarity: SHUN_PACK_CATALOG[code].rarity,
        })),
        createdAt: now,
      },
      select: purchaseView,
    })
    const inventory = await tx.shunItemInventory.findMany({ where: { userId }, select: { code: true, available: true, pending: true } })
    const committedQuota = await readPackQuota(tx, userId, snapshot.weeklyLimit, now, quota.purchased + 1)
    return { ...purchased, balance: debit.totalPoints, inventory, quota: committedQuota, replayed: false }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

export async function readShunPackSettings() {
  const row = await prisma.siteSetting.findUnique({ where: { key: PACK_SETTING_KEY }, select: { value: true } })
  const settings = canonicalConfig(parseConfig(row?.value))
  return { settings, revision: configRevision(settings), active: packFeatureEnabled() }
}

export async function saveShunPackSettings(operatorId: string, draft: unknown, expected: string) {
  if (!isValidShunPackConfig(draft) || !REVISION_PATTERN.test(expected)) {
    throw new ShunPackPurchaseError('INVALID_REQUEST')
  }
  return prisma.$transaction(async tx => {
    await tx.siteSetting.upsert({ where: { key: PACK_SETTING_KEY },
      create: { key: PACK_SETTING_KEY, group: 'shun', value: JSON.stringify(canonicalConfig(DEFAULT_SHUN_PACK)) },
      update: {},
    })
    const rows = await tx.$queryRaw<Array<{ value: string }>>`
      SELECT value FROM SiteSetting WHERE \`key\` = ${PACK_SETTING_KEY} FOR UPDATE`
    const prior = canonicalConfig(parseConfig(rows[0]?.value))
    if (configRevision(prior) !== expected) throw new ShunPackPurchaseError('OFFER_CHANGED')
    const settings = canonicalConfig(draft)
    const revision = configRevision(settings)
    if (revision !== expected) {
      await tx.siteSetting.update({ where: { key: PACK_SETTING_KEY }, data: { value: JSON.stringify(settings) } })
      await tx.userOperationLog.create({ data: {
        userId: operatorId, operatorUserId: operatorId, operatorType: 'ADMIN', category: 'SHUN_MASTER',
        action: 'PACK_CONFIG_UPDATE', source: 'WEB', summary: '更新顺手随机道具包配置',
        targetType: 'SiteSetting', targetId: PACK_SETTING_KEY,
        metadata: { previousRevision: expected, revision, price: settings.price, enabled: settings.enabled, total: settings.total },
      } })
    }
    return { settings, revision, active: packFeatureEnabled() }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

export async function inspectShunPackAccount(uid: number, now = new Date()) {
  const user = await prisma.user.findUnique({ where: { uid }, select: { id: true, uid: true } })
  if (!user) return null
  const userId = user.id
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const [receipts, inventory, challenges, defenses, ledger, configRow, escrow] = await Promise.all([
    prisma.shunItemPackPurchase.findMany({
      where: { userId }, take: 25, orderBy, select: { id: true, price: true, awards: true, total: true, createdAt: true },
    }),
    prisma.shunItemInventory.findMany({ where: { userId }, select: { code: true, available: true, pending: true } }),
    prisma.shunExclusiveChallenge.findMany({
      where: { OR: [{ actorId: userId }, { targetId: userId }] }, take: 25, orderBy,
      select: { id: true, kind: true, status: true, actorId: true, actorDelta: true, targetDelta: true, createdAt: true, expiresAt: true, settledAt: true },
    }),
    prisma.shunDefenseReceipt.findMany({
      where: { OR: [{ actorId: userId }, { targetId: userId }] }, take: 25, orderBy,
      select: { id: true, actorId: true, reflected: true, createdAt: true },
    }),
    prisma.pointLog.findMany({ where: { userId, OR: [
      { action: 'SHUN_ITEM_PACK_PURCHASE' }, { businessKey: { startsWith: 'shun-challenge:' } },
      { action: 'SHUN_STEAL', reason: '顺大师 · 对不起，谢谢' },
    ] }, take: 25, orderBy, select: { id: true, points: true, reason: true, createdAt: true } }),
    prisma.siteSetting.findUnique({ where: { key: PACK_SETTING_KEY }, select: { value: true } }),
    prisma.shunEscrowMovement.findMany({
      where: { userId }, take: 25, orderBy, select: {
        id: true, challengeId: true, kind: true, stake: true, netDelta: true, createdAt: true,
        availableBefore: true, availableAfter: true, heldBefore: true, heldAfter: true,
      },
    }),
  ])
  const quota = await readPackQuota(prisma, userId, canonicalConfig(parseConfig(configRow?.value)).weeklyLimit, now)
  return { uid: user.uid, receipts, inventory, ledger, quota, escrow,
    challenges: challenges.map(({ actorId, actorDelta, targetDelta, ...row }) => ({ ...row,
      role: actorId === userId ? 'actor' : 'target', delta: actorId === userId ? actorDelta : targetDelta,
    })),
    defenses: defenses.map(({ actorId, reflected, ...row }) => ({ ...row, delta: actorId === userId ? -reflected : reflected })),
  }
}
