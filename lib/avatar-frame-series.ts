import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { officialFrameOfferSchema } from '@/lib/official-frame-offer'

export class AvatarFrameSeriesError extends Error {
  constructor(public readonly code: string, public readonly status = 409) { super(code) }
}

type Tx = Prisma.TransactionClient
export type SeriesConfirmation = { seriesId: string; version: number }
export const SERIES_MANUAL_MODES = ['FREE', 'CONDITIONAL_CLAIM', 'POINTS']

// Always hold the frame lock across membership discovery and granting. Administrative
// append takes the same lock before inspecting history; membership is never removed.
export async function lockSeriesFrame(tx: Tx, frameId: string) {
  const rows = await tx.$queryRaw<{ id: string; seriesId: string | null }[]>`SELECT id, seriesId FROM AvatarFrame WHERE id = ${frameId} FOR UPDATE`
  return rows[0] ?? null
}
export async function lockAvatarFrameSeries(tx: Tx, seriesId: string) {
  const rows = await tx.$queryRaw<{ id: string; version: number }[]>`SELECT id, version FROM AvatarFrameSeries WHERE id = ${seriesId} FOR UPDATE`
  return rows[0] ?? null
}

export async function selectSeriesFrame(tx: Tx, userId: string, frameId: string, seriesId: string, confirmation: SeriesConfirmation | undefined, trigger: 'manual' | 'automatic') {
  if (trigger !== 'manual') throw new AvatarFrameSeriesError('SERIES_MANUAL_ONLY')
  const series = await lockAvatarFrameSeries(tx, seriesId)
  if (!series) throw new AvatarFrameSeriesError('SERIES_CHANGED')
  const choice = await tx.avatarFrameSeriesChoice.findUnique({ where: { userId_seriesId: { userId, seriesId } } })
  const conflicting = await tx.userAvatarFrame.findFirst({
    where: { userId, avatarFrameId: { not: frameId }, AvatarFrame: { seriesId } }, select: { id: true },
  })
  if ((choice && choice.avatarFrameId !== frameId) || conflicting)
    throw new AvatarFrameSeriesError('SERIES_ALREADY_CHOSEN')
  const prior = await tx.userAvatarFrame.findFirst({ where: { userId, avatarFrameId: frameId }, select: { id: true } })
  if (prior) {
    // Legacy lawful ownership already constitutes a choice, independent of
    // source or expiry. A repeated selection must never extend/regrant it.
    const owned = await tx.userAvatarFrame.findFirstOrThrow({
      where: { userId, avatarFrameId: frameId }, orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, expiresAt: true, status: true },
    })
    if (owned.status === 'REVOKED') throw new AvatarFrameSeriesError('RIGHT_REVOKED')
    return { recordId: owned.id, expiresAt: owned.expiresAt, created: false as const }
  }
  if (choice) throw new AvatarFrameSeriesError('SERIES_ALREADY_CHOSEN')
  if (!confirmation || confirmation.seriesId !== seriesId || confirmation.version !== series.version)
    throw new AvatarFrameSeriesError('SERIES_CONFIRMATION_REQUIRED')
  await tx.avatarFrameSeriesChoice.create({ data: { userId, seriesId, avatarFrameId: frameId } })
  return null
}

// Caller must be the account-locked manual claim transaction with a choice
// already inserted. All other grant paths fail closed for a series member.
export async function assertSeriesGrant(tx: Tx, input: { userId: string; avatarFrameId: string; sourceType: string; idempotencyScope: string }, seriesId: string) {
  if (input.sourceType !== 'OFFICIAL' || input.idempotencyScope !== 'official-avatar-frame:v1')
    throw new AvatarFrameSeriesError('SERIES_MANUAL_ONLY')
  const choice = await tx.avatarFrameSeriesChoice.findUnique({
    where: { userId_seriesId: { userId: input.userId, seriesId } }, select: { avatarFrameId: true },
  })
  if (choice?.avatarFrameId !== input.avatarFrameId) throw new AvatarFrameSeriesError('SERIES_CONFIRMATION_REQUIRED')
  if (await tx.userAvatarFrame.findFirst({ where: { userId: input.userId, AvatarFrame: { seriesId } }, select: { id: true } }))
    throw new AvatarFrameSeriesError('SERIES_ALREADY_CHOSEN')
}

/** Owner-specific selection must be filtered before pagination/take. */
export function visibleSeriesOffers(userId: string): Prisma.AvatarFrameWhereInput {
  return { OR: [
    { seriesId: null },
    { UserAvatarFrame: { some: { userId } } },
    { Series: { is: { Choices: { none: { userId } }, Frames: { none: { UserAvatarFrame: { some: { userId } } } } } } },
  ] }
}

export async function readAvatarFrameSeries(db: PrismaClient = prisma) {
  return db.avatarFrameSeries.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, version: true, Frames: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true, name: true, imageUrl: true } } },
  })
}
type Configure = { seriesId?: string; version?: number; name: string; appendFrameIds: string[] }
export async function configureAvatarFrameSeries(input: Configure, db: PrismaClient = prisma) {
  const frameIds = [...new Set(input.appendFrameIds)].sort()
  if (!input.name.trim() || input.name.length > 80 || frameIds.length > 100 || (!input.seriesId && !frameIds.length))
    throw new AvatarFrameSeriesError('INVALID_SERIES', 400)
  return db.$transaction(async tx => {
    // Lock all new frames in a deterministic order. Concurrent grants lock
    // the same rows, then the series row; no historic ownership can slip in.
    for (const id of frameIds) {
      const row = await lockSeriesFrame(tx, id)
      if (!row || row.seriesId) throw new AvatarFrameSeriesError('FRAME_ALREADY_ASSIGNED')
      const frame = await tx.avatarFrame.findUniqueOrThrow({ where: { id }, select: { officialOffer: true, MarketProduct: { select: { id: true } }, ActivityReward: { where: { enabled: true }, select: { id: true }, take: 1 } } })
      const offer = officialFrameOfferSchema.safeParse(frame.officialOffer)
      if (frame.MarketProduct || frame.ActivityReward.length || !offer.success || !SERIES_MANUAL_MODES.includes(offer.data.mode))
        throw new AvatarFrameSeriesError('FRAME_NOT_MANUAL_OFFER')
    }
    let seriesId = input.seriesId
    if (seriesId) {
      const existing = await lockAvatarFrameSeries(tx, seriesId)
      if (!existing || existing.version !== input.version) throw new AvatarFrameSeriesError('SERIES_CHANGED')
    } else seriesId = (await tx.avatarFrameSeries.create({ data: { name: input.name } })).id
    const current = await tx.avatarFrame.findMany({ where: { seriesId }, select: { id: true } })
    const allIds = [...current.map(f => f.id), ...frameIds]
    // Do not backfill ownership or deduct fees. Reject a configuration that
    // has any account with more than one historical frame (even expired).
    if (allIds.length > 1) {
      const conflict = await tx.$queryRaw<{ found: number }[]>`SELECT 1 AS found FROM UserAvatarFrame WHERE avatarFrameId IN (${Prisma.join(allIds)}) GROUP BY userId HAVING COUNT(DISTINCT avatarFrameId) > 1 LIMIT 1`
      if (conflict.length) throw new AvatarFrameSeriesError('SERIES_HISTORICAL_CONFLICT')
    }
    if (frameIds.length) {
      const conflict = await tx.$queryRaw<{ found: number }[]>`SELECT 1 AS found FROM UserAvatarFrame o JOIN AvatarFrameSeriesChoice c ON c.userId=o.userId AND c.seriesId=${seriesId} WHERE o.avatarFrameId IN (${Prisma.join(frameIds)}) AND c.avatarFrameId<>o.avatarFrameId LIMIT 1`
      if (conflict.length) throw new AvatarFrameSeriesError('SERIES_HISTORICAL_CONFLICT')
      const changed = await tx.avatarFrame.updateMany({ where: { id: { in: frameIds }, seriesId: null }, data: { seriesId } })
      if (changed.count !== frameIds.length) throw new AvatarFrameSeriesError('SERIES_CHANGED')
    }
    return tx.avatarFrameSeries.update({ where: { id: seriesId }, data: { name: input.name, ...(input.seriesId ? { version: { increment: 1 } } : {}) }, select: { id: true, name: true, version: true } })
  }, { isolationLevel: 'ReadCommitted', timeout: 20000, maxWait: 10000 })
}
