import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { claimOfficialAvatarFrame, OfficialFrameClaimError } from '@/lib/official-frame-claim'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema, type OfficialFrameCondition } from '@/lib/official-frame-offer'

export type OfficialFrameEvidenceEvent = OfficialFrameCondition['kind'] | 'CHECKIN'

function touches(rule: OfficialFrameCondition, event: OfficialFrameEvidenceEvent) {
  if (event === 'CHECKIN') return rule.kind === 'CHECKIN_DATE' || rule.kind === 'CHECKIN_TOTAL'
    || rule.kind === 'CHECKIN_STREAK' || rule.kind === 'DAILY_ALL_TASKS'
  if (event === 'PRESCRIPTION' || event === 'COMMENT' || event === 'GAME') {
    return rule.kind === event || rule.kind === 'DAILY_ALL_TASKS'
  }
  return rule.kind === event
}

/** Call only after committed business events, never while holding an event transaction. */
export async function evaluateOfficialAvatarFramesForUser(
  userId: string, event: OfficialFrameEvidenceEvent, db: PrismaClient = prisma, clock = () => new Date(),
) {
  const now = clock()
  const frames = await db.avatarFrame.findMany({
    where: {
      status: 'ACTIVE', seriesId: null, officialOffer: { not: Prisma.DbNull }, MarketProduct: null,
      UserAvatarFrame: { none: { userId } },
    },
    select: { id: true, officialOffer: true },
  })
  let granted = 0
  let failures = 0
  for (const frame of frames) {
    const parsed = officialFrameOfferSchema.safeParse(frame.officialOffer)
    if (!parsed.success || parsed.data.mode !== 'CONDITIONAL_AUTO' || !frameOfferIsClaimable(parsed.data, now)
      || !parsed.data.conditions.some(rule => touches(rule, event))) continue
    try {
      if (!(await readOfficialFrameProgress(db, userId, parsed.data, now)).eligible) continue
      // The claim rechecks the rule, eligibility and ownership against the database inside the transaction.
      if ((await claimOfficialAvatarFrame({ userId, frameId: frame.id, trigger: 'automatic' }, { db, clock })).created) granted++
    } catch (error) {
      if (error instanceof OfficialFrameClaimError && error.status < 500) continue
      failures++
      console.error('[official-frame.event.failed]', { event, frameId: frame.id })
    }
  }
  return { granted, failures }
}

/** A frame failure cannot invalidate or roll back the originating business action. */
export async function triggerOfficialAvatarFrames(userId: string, event: OfficialFrameEvidenceEvent) {
  try {
    return await evaluateOfficialAvatarFramesForUser(userId, event)
  } catch {
    console.error('[official-frame.event.unavailable]', { event })
    return { granted: 0, failures: 1 }
  }
}
