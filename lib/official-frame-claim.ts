import type { Prisma, PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AvatarFrameSeriesError, lockSeriesFrame, selectSeriesFrame, type SeriesConfirmation } from '@/lib/avatar-frame-series'
import { avatarFrameGrantKey, grantAvatarFrameWithDb } from '@/lib/avatar-frame-service'
import { resolveAvatarFrameExpiry } from '@/lib/avatar-frame'
import { withFrameTransactionRetry } from '@/lib/avatar-frame-market'
import { upsertNotificationWithDb } from '@/lib/notification-write'
import { emitRealtime } from '@/lib/realtime'
import { consumeRegistrationFee } from '@/lib/registration-fee'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { OFFICIAL_FRAME_AUTO_SOURCE_LABEL, frameOfferIsClaimable, officialFrameOfferSchema } from '@/lib/official-frame-offer'

export class OfficialFrameClaimError extends Error {
  constructor(public readonly code: string, public readonly status = 409) { super(code) }
}
const scope = 'official-avatar-frame:v1'
type FrameVersion = { officialOffer: Prisma.JsonValue | null; defaultValidityType: string; defaultValidityDays: number | null; defaultExpiresAt: Date | null }
type Claim = { userId: string; frameId: string; trigger: 'manual' | 'automatic'; expectedPoints?: number; seriesConfirmation?: SeriesConfirmation }

/** Shared by the authenticated claim endpoint and server-only automation. */
export async function claimOfficialAvatarFrame(input: Claim, options: { db?: PrismaClient; clock?: () => Date; assertFrameVersion?: (frame: FrameVersion) => boolean } = {}) {
  const db = options.db ?? prisma
  const result = await withFrameTransactionRetry(() => db.$transaction(async tx => {
    // Lock the owner first, matching existing registration-fee operations.
    const users = await tx.$queryRaw<{id: string}[]>`SELECT id FROM User WHERE id = ${input.userId} FOR UPDATE`
    if (!users.length) throw new OfficialFrameClaimError('USER_NOT_FOUND', 404)
    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { status: true, isDeleted: true } })
    if (user.status !== 'ACTIVE' || user.isDeleted) throw new OfficialFrameClaimError('ACCOUNT_UNAVAILABLE', 403)
    const membership = await lockSeriesFrame(tx, input.frameId)
    if (!membership) throw new OfficialFrameClaimError('OFFER_NOT_FOUND', 404)
    const frame = await tx.avatarFrame.findUnique({
      where: { id: input.frameId },
      select: { id: true, name: true, imageUrl: true, status: true, officialOffer: true,
        defaultValidityType: true, defaultValidityDays: true, defaultExpiresAt: true,
        MarketProduct: { select: { id: true } } },
    })
    if (!frame || frame.MarketProduct) throw new OfficialFrameClaimError('OFFER_NOT_FOUND', 404)
    if (membership.seriesId) {
      try {
        const prior = await selectSeriesFrame(tx, input.userId, frame.id, membership.seriesId, input.seriesConfirmation, input.trigger)
        if (prior) return prior
      } catch (error) {
        if (error instanceof AvatarFrameSeriesError) throw new OfficialFrameClaimError(error.code, error.status)
        throw error
      }
    } else if (input.seriesConfirmation) throw new OfficialFrameClaimError('SERIES_CHANGED')
    const now = options.clock?.() ?? new Date()
    const grantKey = avatarFrameGrantKey({ userId: input.userId, avatarFrameId: frame.id, scope })
    const existing = await tx.userAvatarFrame.findUnique({ where: { grantKey }, select: { id: true, expiresAt: true, status: true } })
    if (existing) {
      if (existing.status === 'REVOKED') throw new OfficialFrameClaimError('RIGHT_REVOKED')
      return { created: false, recordId: existing.id, expiresAt: existing.expiresAt }
    }
    const parsed = officialFrameOfferSchema.safeParse(frame.officialOffer)
    if (!parsed.success || frame.status !== 'ACTIVE' || !frameOfferIsClaimable(parsed.data, now)) {
      throw new OfficialFrameClaimError('OFFER_UNAVAILABLE')
    }
    if (options.assertFrameVersion && !options.assertFrameVersion(frame)) throw new OfficialFrameClaimError('OFFER_CHANGED')
    const offer = parsed.data
    if (input.trigger === 'automatic' ? offer.mode !== 'CONDITIONAL_AUTO' : !['FREE', 'CONDITIONAL_CLAIM', 'POINTS'].includes(offer.mode)) {
      throw new OfficialFrameClaimError('OFFER_MODE_MISMATCH')
    }
    if (input.trigger === 'automatic') {
      // Auto grants never reissue, extend or replace a frame received from any source.
      const previous = await tx.userAvatarFrame.findFirst({
        where: { userId: input.userId, avatarFrameId: frame.id }, select: { id: true },
      })
      if (previous) throw new OfficialFrameClaimError('FRAME_PREVIOUSLY_GRANTED')
    }
    if (!(await readOfficialFrameProgress(tx, input.userId, offer, now)).eligible) throw new OfficialFrameClaimError('CONDITIONS_NOT_MET', 403)
    const cutoff = resolveAvatarFrameExpiry({ validityType: frame.defaultValidityType, validityDays: frame.defaultValidityDays, expiresAt: frame.defaultExpiresAt, from: now })
    if (frame.defaultValidityType !== 'PERMANENT' && (!cutoff || cutoff <= now)) throw new OfficialFrameClaimError('OFFER_EXPIRED')
    const labels = { FREE: '官方免费领取', CONDITIONAL_CLAIM: '达成条件领取', CONDITIONAL_AUTO: OFFICIAL_FRAME_AUTO_SOURCE_LABEL,
      POINTS: '官方挂号费兑换', ADMIN: '后台发放', ACTIVITY: '活动奖励', REDEMPTION_CODE: '兑换码兑换' }
    const sourceLabel = labels[offer.mode]
    if (offer.mode === 'POINTS') {
      if (!offer.points || offer.points !== input.expectedPoints) throw new OfficialFrameClaimError('PRICE_CHANGED')
      try {
        const debit = await consumeRegistrationFee(tx, {
          userId: input.userId, amount: offer.points, action: 'AVATAR_FRAME_PURCHASE', reason: '官方头像框 · ' + frame.name,
          businessKey: 'official-avatar-frame:' + grantKey, now,
        })
        if (debit.duplicate) throw new OfficialFrameClaimError('LEDGER_RECONCILIATION_REQUIRED', 503)
      } catch (error) {
        if (error instanceof RangeError && error.message === 'REGISTRATION_FEE_INSUFFICIENT') throw new OfficialFrameClaimError('INSUFFICIENT_POINTS')
        throw error
      }
    }
    const granted = await grantAvatarFrameWithDb(tx, {
      userId: input.userId, avatarFrameId: frame.id, sourceType: 'OFFICIAL', sourceId: frame.id,
      sourceLabel, idempotencyScope: scope, grantedAt: now,
    })
    const key = 'avatar-frame:' + granted.recordId
    await upsertNotificationWithDb(tx, {
      where: { recipientId_key: { recipientId: input.userId, key } },
      create: { type: 'SYSTEM', title: '你获得了头像框「' + frame.name + '」', content: sourceLabel,
        imageUrl: frame.imageUrl, link: '/profile/avatar-frames', recipientId: input.userId, key },
      update: {},
    }, { operation: 'official-avatar-frame.claim', userId: input.userId })
    await tx.userAvatarFrame.update({ where: { id: granted.recordId }, data: { notifiedAt: now } })
    return granted
  }, { isolationLevel: 'ReadCommitted', timeout: 20_000, maxWait: 10_000 }))
  if (result.created) {
    try { emitRealtime(input.userId, 'notification') } catch { /* durable notification already committed */ }
  }
  return result
}
