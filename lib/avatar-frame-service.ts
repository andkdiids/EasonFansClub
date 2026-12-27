import { normalizeAvatarFrameEffects } from '@/lib/avatar-frame-effects'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { assertSeriesGrant, lockSeriesFrame } from '@/lib/avatar-frame-series'
import { publicImageUrl } from '@/lib/images'
import {
  AVATAR_FRAME_SOURCE_LABELS,
  isAvatarFrameSourceType,
  resolveAvatarFrameExpiry,
  resolveUserAvatarFrameStatus,
  type AvatarFramePublicInfo,
  type AvatarFrameSourceType,
  type AvatarFrameValidityType,
} from '@/lib/avatar-frame'

type Db = PrismaClient | Prisma.TransactionClient

export type GrantAvatarFrameInput = {
  userId: string
  avatarFrameId: string
  sourceType: AvatarFrameSourceType | string
  sourceId?: string | null
  sourceLabel?: string | null
  grantedBy?: string | null
  grantReason?: string | null
  validityType?: AvatarFrameValidityType
  validityDays?: number | null
  expiresAt?: Date | null
  /** 幂等维度：同一用户 + 同一头像框 + 该来源标识只发一次。 */
  idempotencyScope: string
  grantedAt?: Date
}

export type GrantAvatarFrameResult = {
  created: boolean
  recordId: string
  expiresAt: Date | null
}

function stableHash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function avatarFrameGrantKey(input: { userId: string; avatarFrameId: string; scope: string }) {
  return stableHash(`avatar-frame:${input.userId}:${input.avatarFrameId}:${input.scope}`)
}

function normalizeSourceType(value: string): AvatarFrameSourceType {
  return isAvatarFrameSourceType(value) ? value : 'ADMIN_GRANT'
}

/**
 * 统一头像框发放服务：后台指定发放、活动奖励、后续兑换码全部走这里。
 * - 通过 grantKey 唯一约束保证重复请求/任务重试不会重复发放；
 * - 事务内先锁用户行，避免并发重复插入与佩戴状态竞争。
 */
export async function grantAvatarFrameWithDb(db: Db, input: GrantAvatarFrameInput): Promise<GrantAvatarFrameResult> {
  if ('$transaction' in db) return db.$transaction(tx => grantAvatarFrameWithDb(tx, input), { isolationLevel: 'ReadCommitted' })
  // Keep the common owner-before-asset order for direct/admin and existing transaction callers.
  const owner = await db.$queryRaw<{ id: string }[]>`SELECT id FROM User WHERE id = ${input.userId} FOR UPDATE`
  if (!owner.length) throw new Error('AVATAR_FRAME_OWNER_NOT_FOUND')
  const membership = await lockSeriesFrame(db, input.avatarFrameId)
  if (!membership) throw new Error('AVATAR_FRAME_NOT_FOUND')
  const grantedAt = input.grantedAt || new Date()
  const sourceType = normalizeSourceType(input.sourceType)
  const grantKey = avatarFrameGrantKey({ userId: input.userId, avatarFrameId: input.avatarFrameId, scope: input.idempotencyScope })

  const existing = await db.userAvatarFrame.findUnique({ where: { grantKey }, select: { id: true, expiresAt: true } })
  if (existing) return { created: false, recordId: existing.id, expiresAt: existing.expiresAt }

  if (membership.seriesId) await assertSeriesGrant(db, input, membership.seriesId)
  const frame = await db.avatarFrame.findUnique({
    where: { id: input.avatarFrameId },
    select: { id: true, status: true, name: true, defaultValidityType: true, defaultValidityDays: true, defaultExpiresAt: true },
  })
  if (!frame) throw new Error('AVATAR_FRAME_NOT_FOUND')

  const validityType = input.validityType ?? frame.defaultValidityType
  const expiresAt = resolveAvatarFrameExpiry({
    validityType,
    validityDays: input.validityDays ?? frame.defaultValidityDays,
    expiresAt: input.expiresAt ?? frame.defaultExpiresAt,
    from: grantedAt,
  })

  try {
    const record = await db.userAvatarFrame.create({
      data: {
        userId: input.userId,
        avatarFrameId: input.avatarFrameId,
        sourceType,
        sourceId: input.sourceId?.slice(0, 191) ?? null,
        sourceLabel: (input.sourceLabel || AVATAR_FRAME_SOURCE_LABELS[sourceType]).slice(0, 120),
        grantedAt,
        expiresAt,
        status: 'ACTIVE',
        grantedBy: input.grantedBy ?? null,
        grantReason: input.grantReason?.slice(0, 500) ?? null,
        grantKey,
      },
      select: { id: true, expiresAt: true },
    })
    return { created: true, recordId: record.id, expiresAt: record.expiresAt }
  } catch (error) {
    // 并发下唯一约束冲突等价于“已经发放过”，对调用方仍是幂等成功。
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const duplicate = await db.userAvatarFrame.findUnique({ where: { grantKey }, select: { id: true, expiresAt: true } })
      if (duplicate) return { created: false, recordId: duplicate.id, expiresAt: duplicate.expiresAt }
    }
    throw error
  }
}

/** 获得头像框后的系统通知；key 绑定发放记录，核销重试不会重复通知。 */
export async function notifyAvatarFrameGranted(input: {
  userId: string
  recordId: string
  frameName: string
  imageUrl: string | null
  sourceLabel: string
  expiresAt: Date | null
}) {
  const { upsertNotificationWithDb } = await import('@/lib/notification-write')
  const expiryText = input.expiresAt
    ? `有效期至 ${formatBeijingDate(input.expiresAt)}`
    : '永久有效'
  await upsertNotificationWithDb(prisma, {
    where: { recipientId_key: { recipientId: input.userId, key: `avatar-frame:${input.recordId}` } },
    create: {
      type: 'SYSTEM',
      title: `恭喜你获得限定头像框『${input.frameName}』！`,
      content: `获取来源：${input.sourceLabel} · ${expiryText}`,
      imageUrl: input.imageUrl ?? null,
      link: '/profile/avatar-frames',
      recipientId: input.userId,
      key: `avatar-frame:${input.recordId}`,
    },
    update: {},
  }, { operation: 'avatar-frame.grant-notification', userId: input.userId }).catch((error) => {
    console.error('[avatar-frame.notify]', { userId: input.userId, recordId: input.recordId, error })
  })
  await prisma.userAvatarFrame.update({ where: { id: input.recordId }, data: { notifiedAt: new Date() } }).catch(() => null)
}

function formatBeijingDate(value: Date) {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value)
}

export type EquipAvatarFrameResult =
  | { ok: true; frameId: string; frame: AvatarFramePublicInfo }
  | { ok: false; code: 'NOT_FOUND' | 'NOT_OWNED' | 'EXPIRED' | 'FRAME_DISABLED'; message: string }

/**
 * 佩戴头像框。所有权与有效期一律以服务端数据为准，
 * 客户端只能传“自己的一条获得记录 id”。
 */
export async function equipAvatarFrame(userId: string, userAvatarFrameId: string, now = new Date()): Promise<EquipAvatarFrameResult> {
  return prisma.$transaction(async (tx): Promise<EquipAvatarFrameResult> => {
    await tx.$queryRaw<Array<{ id: string }>>`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`
    const record = await tx.userAvatarFrame.findFirst({
      where: { id: userAvatarFrameId, userId },
      select: { id: true, status: true, expiresAt: true, avatarFrameId: true, AvatarFrame: { select: { id: true, name: true, imageUrl: true, status: true, avatarScale: true, avatarOffsetX: true, avatarOffsetY: true, frameScale: true, effects: true } } },
    })
    if (!record) return { ok: false, code: 'NOT_OWNED', message: '你没有这个头像框' }
    const status = resolveUserAvatarFrameStatus(record, now)
    if (status !== 'ACTIVE') {
      if (status === 'EXPIRED' && record.status !== 'EXPIRED') {
        await tx.userAvatarFrame.update({ where: { id: record.id }, data: { status: 'EXPIRED' } })
      }
      return { ok: false, code: 'EXPIRED', message: '头像框已过期，无法佩戴' }
    }
    if (record.AvatarFrame.status !== 'ACTIVE') return { ok: false, code: 'FRAME_DISABLED', message: '该头像框已下架' }
    await tx.user.update({ where: { id: userId }, data: { equippedAvatarFrameId: record.id } })
    return { ok: true, frameId: record.avatarFrameId, frame: toPublicInfo(record.AvatarFrame) }
  })
}

export async function unequipAvatarFrame(userId: string, expectedId?: string) {
  if (expectedId !== undefined) {
    const result = await prisma.user.updateMany({ where: { id: userId, equippedAvatarFrameId: expectedId }, data: { equippedAvatarFrameId: null } })
    return result.count === 1
  }
  await prisma.user.update({ where: { id: userId }, data: { equippedAvatarFrameId: null } })
  return true
}

/**
 * 过期清理：把到期记录标记为 EXPIRED，并解除仍佩戴着失效头像框的用户。
 * 由定时任务与读取路径共同触发，保证“过期后恢复默认头像”。
 *
 * 注意：记录可能已被其他路径（佩戴校验、后台收回）提前标记为 EXPIRED，
 * 这类记录不在本轮 ACTIVE 列表里，但仍可能被用户佩戴着，
 * 因此还要单独清理指向非 ACTIVE 记录的残留佩戴指针。
 */
export async function sweepExpiredAvatarFrames(now = new Date()) {
  const expired = await prisma.userAvatarFrame.findMany({
    where: { status: 'ACTIVE', expiresAt: { not: null, lte: now } },
    select: { id: true },
    take: 500,
  })
  const ids = expired.map((row) => row.id)
  if (ids.length) await prisma.userAvatarFrame.updateMany({ where: { id: { in: ids } }, data: { status: 'EXPIRED' } })

  const cleared = ids.length
    ? await prisma.user.updateMany({ where: { equippedAvatarFrameId: { in: ids } }, data: { equippedAvatarFrameId: null } })
    : { count: 0 }

  const stale = await prisma.user.findMany({
    where: { equippedAvatarFrameId: { not: null }, EquippedAvatarFrame: { status: { not: 'ACTIVE' } } },
    select: { id: true },
    take: 500,
  })
  const staleCleared = stale.length
    ? await prisma.user.updateMany({ where: { id: { in: stale.map((row) => row.id) } }, data: { equippedAvatarFrameId: null } })
    : { count: 0 }

  return { expired: ids.length, unequipped: cleared.count + staleCleared.count }
}

export type AvatarFrameCollectionItem = {
  renderDisabled?:boolean
  market?: {productId:string;creatorUid:number;creatorName:string;canRenew:boolean;canRepurchase:boolean;listed:boolean}|null
  frameId: string
  name: string
  description: string | null
  imageUrl: string
  placement: { effects?: ReturnType<typeof normalizeAvatarFrameEffects>; avatarScale: number; avatarOffsetX: number; avatarOffsetY: number; frameScale: number }
  recordId: string | null
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED'
  equipped: boolean
  grantedAt: string | null
  expiresAt: string | null
  sourceType: string | null
  sourceLabel: string | null
  recordCount: number
}

/** 收藏馆：同一头像框多次获得时合并展示，优先展示仍有效且到期最晚的一条。 */
export async function getAvatarFrameCollection(userId: string, now = new Date()) {
  const records = await prisma.userAvatarFrame.findMany({
    where: { userId },
    orderBy: [{ grantedAt: 'desc' }],
    select: {
      id: true,
      status: true,
      grantedAt: true,
      expiresAt: true,
      sourceType: true,
      sourceLabel: true,
      avatarFrameId: true,
      AvatarFrame: {
        select: { id: true, name: true, description: true, imageUrl: true, avatarScale: true, avatarOffsetX: true, avatarOffsetY: true, frameScale: true, effects: true, status: true,MarketProduct:{select:{id:true,listed:true,violationDisabled:true,Creator:{select:{uid:true,nickname:true,nicknameModerationStatus:true,nicknameViolationDisplay:true,status:true,isDeleted:true}}}} },
      },
    },
  })
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { equippedAvatarFrameId: true } })

  const byFrame = new Map<string, typeof records>()
  for (const record of records) {
    const list = byFrame.get(record.avatarFrameId) || []
    list.push(record)
    byFrame.set(record.avatarFrameId, list)
  }

  const marketRule=records.some(record=>record.AvatarFrame.MarketProduct)?await prisma.frameMarketRule.findFirst({where:{effectiveAt:{lte:now}},orderBy:[{effectiveAt:'desc'},{version:'desc'}],select:{enabled:true,renewalHours:true}}):null
  const items: AvatarFrameCollectionItem[] = []
  for (const [frameId, list] of byFrame) {
    const frame = list[0].AvatarFrame
    const usable = list
      .filter((record) => resolveUserAvatarFrameStatus(record, now) === 'ACTIVE')
      .sort((a, b) => (b.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY) - (a.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY))
    const primary = usable[0] || list[0]
    const status = resolveUserAvatarFrameStatus(primary, now)
    const market=frame.MarketProduct,marketAvailable=Boolean(marketRule?.enabled&&market?.listed&&!market.violationDisabled&&frame.status==='ACTIVE'&&market.Creator.status==='ACTIVE'&&!market.Creator.isDeleted&&!list.some(record=>record.sourceType==='MARKET'&&record.status==='REVOKED'))
    items.push({
      frameId,
      renderDisabled:frame.status!=='ACTIVE',
      name: frame.name,
      description: frame.description,
      imageUrl: publicImageUrl(frame.imageUrl) || frame.imageUrl,
      placement: {
        avatarScale: frame.avatarScale,
        avatarOffsetX: frame.avatarOffsetX,
        avatarOffsetY: frame.avatarOffsetY,
        frameScale: frame.frameScale, ...(frame.effects ? { effects: normalizeAvatarFrameEffects(frame.effects) } : {}),
      },
      recordId: primary.id,
      status,
      equipped: Boolean(user?.equippedAvatarFrameId && list.some((record) => record.id === user.equippedAvatarFrameId && resolveUserAvatarFrameStatus(record, now) === 'ACTIVE')),
      grantedAt: primary.grantedAt.toISOString(),
      expiresAt: primary.expiresAt?.toISOString() ?? null,
      sourceType: primary.sourceType,
      sourceLabel: primary.sourceLabel,
      recordCount: list.length,
      market:frame.MarketProduct?{productId:frame.MarketProduct.id,creatorUid:frame.MarketProduct.Creator.uid,creatorName:getPublicUserDisplayName(frame.MarketProduct.Creator),listed:marketAvailable,canRenew:status==='ACTIVE'&&primary.expiresAt!==null&&primary.expiresAt.getTime()-now.getTime()<=(marketRule?.renewalHours??72)*3600000&&marketAvailable,canRepurchase:status==='EXPIRED'&&marketAvailable}:null,
    })
  }

  items.sort((a, b) => {
    const weight = (item: AvatarFrameCollectionItem) => (item.equipped ? 0 : item.status === 'ACTIVE' ? 1 : item.status === 'EXPIRED' ? 2 : 3)
    const diff = weight(a) - weight(b)
    if (diff !== 0) return diff
    return (b.grantedAt || '').localeCompare(a.grantedAt || '')
  })

  return { items, equippedRecordId: user?.equippedAvatarFrameId ?? null }
}

export async function getUserEquippedAvatarFrame(userId: string, now = new Date()): Promise<AvatarFramePublicInfo | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      equippedAvatarFrameId: true,
      EquippedAvatarFrame: {
        select: {
          id: true, status: true, expiresAt: true,
          AvatarFrame: { select: { id: true, name: true, imageUrl: true, status: true, avatarScale: true, avatarOffsetX: true, avatarOffsetY: true, frameScale: true, effects: true } },
        },
      },
    },
  })
  const record = user?.EquippedAvatarFrame
  if (!record) return null
  if (record.AvatarFrame.status !== 'ACTIVE') return null
  if (resolveUserAvatarFrameStatus(record, now) !== 'ACTIVE') return null
  return toPublicInfo(record.AvatarFrame)
}

export function toPublicInfo(frame: {
  id: string
  name: string
  imageUrl: string
  avatarScale: number
  avatarOffsetX: number
  avatarOffsetY: number
  frameScale: number
  effects?: unknown
}): AvatarFramePublicInfo {
  return {
    frameId: frame.id,
    name: frame.name,
    imageUrl: publicImageUrl(frame.imageUrl) || frame.imageUrl,
    avatarScale: frame.avatarScale,
    avatarOffsetX: frame.avatarOffsetX,
    avatarOffsetY: frame.avatarOffsetY,
    frameScale: frame.frameScale, ...(frame.effects ? { effects: normalizeAvatarFrameEffects(frame.effects) } : {}),
  }
}

/**
 * 列表批量读取佩戴状态，避免每个头像一次查询（N+1）。
 * 只有“有效佩戴 + 头像框启用”的用户才会出现在结果里。
 */
export async function getEquippedAvatarFramesByUids(uids: number[], now = new Date()) {
  const unique = [...new Set(uids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))].slice(0, 200)
  if (!unique.length) return {} as Record<string, AvatarFramePublicInfo>
  const users = await prisma.user.findMany({
    where: { uid: { in: unique }, equippedAvatarFrameId: { not: null }, isDeleted: false, status: 'ACTIVE' },
    select: {
      uid: true,
      EquippedAvatarFrame: {
        select: {
          id: true, status: true, expiresAt: true,
          AvatarFrame: { select: { id: true, name: true, imageUrl: true, status: true, avatarScale: true, avatarOffsetX: true, avatarOffsetY: true, frameScale: true, effects: true } },
        },
      },
    },
  })
  const result: Record<string, AvatarFramePublicInfo> = {}
  for (const user of users) {
    const record = user.EquippedAvatarFrame
    if (!record || record.AvatarFrame.status !== 'ACTIVE') continue
    if (resolveUserAvatarFrameStatus(record, now) !== 'ACTIVE') continue
    result[String(user.uid)] = toPublicInfo(record.AvatarFrame)
  }
  return result
}

export type AvatarFrameAdminStats = { grantedUsers: number; equippedUsers: number; records: number }

export async function getAvatarFrameAdminStats(frameIds: string[]): Promise<Record<string, AvatarFrameAdminStats>> {
  if (!frameIds.length) return {}
  const [records, distinctUsers, equipped] = await Promise.all([
    prisma.userAvatarFrame.groupBy({
      by: ['avatarFrameId'],
      where: { avatarFrameId: { in: frameIds } },
      _count: { _all: true },
    }),
    prisma.userAvatarFrame.findMany({
      where: { avatarFrameId: { in: frameIds } },
      select: { avatarFrameId: true, userId: true },
      distinct: ['avatarFrameId', 'userId'],
    }),
    prisma.user.findMany({
      where: { equippedAvatarFrameId: { not: null } },
      select: { EquippedAvatarFrame: { select: { avatarFrameId: true } } },
    }),
  ])
  const result: Record<string, AvatarFrameAdminStats> = {}
  for (const frameId of frameIds) {
    result[frameId] = {
      grantedUsers: distinctUsers.filter((row) => row.avatarFrameId === frameId).length,
      equippedUsers: equipped.filter((row) => row.EquippedAvatarFrame?.avatarFrameId === frameId).length,
      records: records.find((row) => row.avatarFrameId === frameId)?._count._all ?? 0,
    }
  }
  return result
}
