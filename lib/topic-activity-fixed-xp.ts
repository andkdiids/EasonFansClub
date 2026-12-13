import type { Prisma } from '@prisma/client'
import { calculateGrowthSummary, listGrowthLevels } from '@/lib/growth'
import { USER_REWARD_MAX_AMOUNT, USER_REWARD_PERMISSION } from '@/lib/user-reward-constants'

const sourceType = 'TOPIC_ACTIVITY_FIXED_XP'
const MYSQL_SIGNED_INT_MAX = 2_147_483_647
export const TOPIC_FIXED_XP_MAX = USER_REWARD_MAX_AMOUNT

export class TopicFixedXpError extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super(code)
    this.name = 'TopicFixedXpError'
  }
}

// Stage B: enable with the Stage A enum and compatible readers already deployed.
const TOPIC_FIXED_XP_RELEASE_ENABLED: boolean = true

export function topicFixedXpWritesEnabled() {
  if (process.env.NODE_ENV !== 'test') return TOPIC_FIXED_XP_RELEASE_ENABLED
  const override = process.env.TOPIC_FIXED_XP_TEST_ONLY
  if (override !== '0' && override !== '1') return TOPIC_FIXED_XP_RELEASE_ENABLED
  const database = process.env.DATABASE_URL
  // Do not allow a test fixture override with any non-disposable database.
  if (database) {
    if (process.env.TOPIC_FIXED_XP_MYSQL_QA !== '1' || database !== process.env.TOPIC_FIXED_XP_MYSQL_URL) return false
    try {
      const url = new URL(database)
      if (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.port !== '33389' ||
          url.pathname !== '/ecfc_topic_fixed_xp_qa' || url.search || url.hash) return false
    } catch { return false }
  }
  return override === '1'
}

export function normalizeTopicFixedXpConfig(input: {
  type: unknown; experience?: unknown; condition?: unknown; requiresReview?: unknown
}): number {
  if (input.type === 'POINTS' && (input.experience === undefined || input.experience === 0)) return 0
  if (input.type !== 'EXPERIENCE' || !['APPROVED_COMMENT', 'POLL', 'TEST', 'ADMIN_REVIEW'].includes(String(input.condition)) || input.requiresReview !== true ||
      typeof input.experience !== 'number' || !Number.isSafeInteger(input.experience) ||
      input.experience < 1 || input.experience > TOPIC_FIXED_XP_MAX) {
    throw new TopicFixedXpError('TOPIC_FIXED_XP_CONFIG_INVALID', 400)
  }
  return input.experience
}

/** Call for positive XP configuration and approving/rejecting an XP claim, with the real session actor. */
export async function assertTopicFixedXpAdmin(tx: Pick<Prisma.TransactionClient, 'user'>, actorId: string) {
  if (!topicFixedXpWritesEnabled()) throw new TopicFixedXpError('TOPIC_FIXED_XP_NOT_ENABLED', 503)
  const actor = await tx.user.findFirst({
    where: { id: actorId, status: 'ACTIVE', isDeleted: false, uid: { gt: 0 },
      OR: [
        { role: 'SUPER_ADMIN' },
        { role: 'ADMIN', AND: [
          { AdminPermission: { some: { enabled: true, permissionKey: 'activity_manage' } } },
          { AdminPermission: { some: { enabled: true, permissionKey: USER_REWARD_PERMISSION } } },
        ] },
      ],
    },
    select: { id: true },
  })
  if (!actor) throw new TopicFixedXpError('TOPIC_FIXED_XP_FORBIDDEN', 403)
}

type LockedGrant = {
  id: string; userId: string; origin: string; kind: string; status: string; rewardSnapshot: unknown
}

function snapshotRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/**
 * Only call under the existing Activity -> Grant row locks and after release/evidence validation.
 * Atomic with the caller transaction: receipt, user's XP, level and GRANTED all commit together.
 */
export async function grantFixedTopicXpInTransaction(tx: Prisma.TransactionClient, grant: LockedGrant, now: Date) {
  if (!topicFixedXpWritesEnabled()) throw new TopicFixedXpError('TOPIC_FIXED_XP_NOT_ENABLED', 503)
  if (grant.origin !== 'FIXED' || grant.kind !== 'EXPERIENCE') throw new TopicFixedXpError('TOPIC_FIXED_XP_GRANT_INVALID')
  if (grant.status === 'GRANTED' || grant.status === 'CANCELLED') return
  if (!['PENDING', 'FAILED', 'PROCESSING'].includes(grant.status)) throw new TopicFixedXpError('TOPIC_FIXED_XP_GRANT_INVALID')
  const snapshot = snapshotRecord(grant.rewardSnapshot)
  if (snapshot.approvalStatus !== 'APPROVED' || typeof snapshot.approvedById !== 'string' || !snapshot.approvedById.trim() ||
      typeof snapshot.approvedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.approvedAt))) {
    throw new TopicFixedXpError('TOPIC_FIXED_XP_NOT_APPROVED')
  }
  const amount = normalizeTopicFixedXpConfig({
    type: snapshot.type, experience: snapshot.experience, condition: snapshot.condition, requiresReview: snapshot.requiresReview,
  })
  if (amount < 1) throw new TopicFixedXpError('TOPIC_FIXED_XP_GRANT_INVALID')

  await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${grant.userId} FOR UPDATE`
  const user = await tx.user.findFirst({
    where: { id: grant.userId, uid: { gt: 0 }, status: 'ACTIVE', isDeleted: false },
    select: { id: true, experience: true, exp: true },
  })
  if (!user) throw new TopicFixedXpError('TOPIC_FIXED_XP_RECIPIENT_UNAVAILABLE')
  const receiptKey = { sourceType_sourceId: { sourceType, sourceId: grant.id } }
  const existing = await tx.experienceLog.findUnique({ where: receiptKey, select: { userId: true, amount: true, type: true } })
  if (existing && (existing.userId !== user.id || existing.amount !== amount || existing.type !== 'ACTIVITY')) {
    throw new TopicFixedXpError('TOPIC_FIXED_XP_RECEIPT_CONFLICT')
  }
  if (!existing) {
    if (user.experience > MYSQL_SIGNED_INT_MAX - amount || user.exp > MYSQL_SIGNED_INT_MAX - amount) {
      throw new TopicFixedXpError('TOPIC_FIXED_XP_BALANCE_OVERFLOW')
    }
    const nextLevel = calculateGrowthSummary(user.experience + amount, await listGrowthLevels(tx)).level
    await tx.experienceLog.create({ data: {
      userId: user.id, amount, type: 'ACTIVITY', sourceType, sourceId: grant.id, createdAt: now,
      description: '话题活动固定经验奖励',
    } })
    await tx.user.update({ where: { id: user.id }, data: {
      experience: { increment: amount }, exp: { increment: amount }, level: nextLevel,
    } })
  }
  await tx.topicActivityRewardGrant.update({ where: { id: grant.id }, data: {
    status: 'GRANTED', grantedAt: now, errorMessage: null,
  } })
}
