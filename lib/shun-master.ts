import { isShunPackRuntimeReady } from '@/lib/shun-pack-runtime'
import { canServiceExistingShunPack } from '@/lib/shun-pack-service-attestation'
import { Prisma } from '@prisma/client'
import { createHmac, randomBytes, randomInt } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { createNotificationWithDb } from '@/lib/notification-write'
import { awardRegistrationFee, consumeRegistrationFee, getRegistrationFeeHistoryWindow, type RegistrationFeeHistoryRange } from '@/lib/registration-fee'
import { activityTier, captureMode, defaultShunConfig, friendPoolDraw, pickStratified, shunDay, shunRulesChanged, validateShunConfig, weightedIndex, SHUN_CAPTURE_NOTIFY_STATUS, SHUN_CAPTURE_NOTIFY_WINDOW_MS, SHUN_NOTIFY_STATUS, SHUN_NOTIFY_WINDOW_MS, type ShunConfig } from './shun-master-rules'
import { ANONYMOUS_LETTER_NOTIFICATION, anonymousLetterNotificationLink, readAnonymousMessageField, type AnonymousMessageField } from './shun-anonymous-letter'
import { CAPTURE_RESULT_NOTIFICATION, captureInvestigationLink, captureLetterLink, readCaptureMessageField } from './shun-capture-letter'
import { shunInvestigationLink } from './shun-letter-notification'
import { shunPerson, shunPersonFields } from './shun-person'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { buildShunCaptureSnapshot, completeShunCaptureSlots, hasShunCaptureSnapshot, prepareShunCaptureSlots, visibleShunCaptureIds } from './shun-capture-candidates'
import { pickDecoys, type DecoyCandidate } from './shun-decoys'
import { triggerBadgeEvaluation } from './badge-rule-engine'
import { shunClosedMessage, shunOpenHoursState } from './shun-open-hours'
import { defaultShunItemRules, shunItemsFeatureEnabled, validateShunItemDraft } from './shun-item-config'
import { drawShunItem, isFreeShunItemCode, SHUN_GIFT_WEIGHTS, SHUN_ITEM_CATALOG } from './shun-item-rules'
import { lockShunItemUsers, postShunItemMovement, ShunItemInventoryError } from './shun-item-inventory'
import { normalizeAttackCodes, resolveShunCombo, shunTakeAmounts, SHUN_ATTACK_CODES, type ShunAttackCode, type ShunCombo } from './shun-combo'
import { drawShunDefense, SHUN_PACK_EXCLUSIVE_ITEMS } from './shun-pack-rules'
import { matchesTargetFriend } from './shun-friend-search'
import { getMutualFriendIds } from '@/lib/relation'
import { advanceShunExclusiveChallenge, openShunExclusiveChallenge, readShunHeld, ShunExclusiveError } from './shun-exclusive-challenge'
import { challengeHold, isShunChallengeChoice, type ChallengeKind } from './shun-challenge-state'
import { readShunDailyReceiveQuota, shunReceiveQuotaUsed, SHUN_DAILY_RECEIVE_LIMIT } from './shun-daily-receive-limit'

// Re-exported for callers that historically imported it from the service.
export { shunPerson } from './shun-person'

type Tx = Prisma.TransactionClient
type Round = Prisma.ShunMasterRoundGetPayload<Record<string, never>>
const eligible = { isDeleted: false, status: 'ACTIVE' } as const
// A permanent opt-out is durable and irreversible; it participates in every
// authoritative eligibility check, both in Prisma predicates and raw SQL.
const stillParticipating = { permanentlyOptedOutAt: null } as const
const transactionAccount = { ...eligible, ...stillParticipating, Profile: { isNot: null } } as const
const candidateAccount = Prisma.sql`
  u.status = 'ACTIVE' AND u.isDeleted = false
  AND u.permanentlyOptedOutAt IS NULL
  AND EXISTS (SELECT 1 FROM Profile p WHERE p.userId = u.id)
`
const hasSpendableBalance = Prisma.sql`u.points > 0`

export async function getShunCandidateSummary(tx: Tx, day: string, victimCap: number) {
  const rows = await tx.$queryRaw<{ reason: string; count: bigint }[]>`
    SELECT pool.reason, COUNT(*) AS count FROM (
      SELECT CASE
        WHEN NOT (${candidateAccount}) THEN 'account'
        WHEN NOT (${hasSpendableBalance}) THEN 'balance'
        WHEN reached.victimId IS NOT NULL THEN 'dailyCap'
        ELSE 'eligible'
      END AS reason
      FROM User u
      LEFT JOIN (
        SELECT victimId FROM ShunMasterRound WHERE day = ${day}
        GROUP BY victimId HAVING COUNT(*) >= ${victimCap}
      ) reached ON reached.victimId = u.id
    ) pool GROUP BY pool.reason
  `
  const counts = new Map(rows.map(row => [row.reason, Number(row.count)]))
  return {
    day, eligible: counts.get('eligible') ?? 0,
    excluded: { account: counts.get('account') ?? 0,
      balance: counts.get('balance') ?? 0, dailyCap: counts.get('dailyCap') ?? 0 },
  }
}
/** One eligible target, already reduced to the activity tier the lottery needs. */
type TargetCandidate = { id: string; uid: number; tier: number }

/**
 * Read-only snapshot of every account that may be drawn as a target.
 *
 * It is deliberately taken OUTSIDE the settlement transaction: the two-stage
 * lottery needs the whole eligible population (a 128-row sample would let
 * headcount dominate again), and doing that scan while holding the settings row
 * lock made concurrent transfers time out. Nothing here is authoritative — the
 * chosen victim is re-verified under `FOR UPDATE` before any amount moves.
 */
async function loadTargetPopulation(rangeStart: Date, day: string, now: Date): Promise<TargetCandidate[]> {
  const pool = await prisma.$queryRaw<{ id: string; uid: number; lastActiveAt: Date | null; lastLoginAt: Date | null }[]>`
    SELECT u.id, u.uid, u.lastActiveAt, u.lastLoginAt FROM User u
    WHERE ${candidateAccount} AND ${hasSpendableBalance}`
  if (!pool.length) return []
  const checkins = await prisma.checkIn.findMany({ where: { userId: { in: pool.map(({ id }) => id) },
    checkinDateKey: { gte: shunDay(rangeStart), lte: day }, isMakeUp: false }, select: { userId: true, checkinDateKey: true } })
  const activeDays = new Map<string, Set<string>>()
  for (const checkin of checkins) {
    const days = activeDays.get(checkin.userId) || new Set<string>()
    days.add(checkin.checkinDateKey)
    activeDays.set(checkin.userId, days)
  }
  // Same activity definition as before: distinct days in the window, plus the
  // days of the last activity and login when they fall inside it.
  return pool.map((user) => {
    const days = activeDays.get(user.id) || new Set<string>()
    for (const date of [user.lastActiveAt, user.lastLoginAt]) if (date && date >= rangeStart && date <= now) days.add(shunDay(date))
    return { id: user.id, uid: user.uid, tier: activityTier(days.size) }
  })
}

/** Accepted, undirected friendships of one account. Pending requests and follows never appear here. */
async function loadFriendIds(actorId: string) {
  // FRIEND_RELATION_V3: the shun friend pool must use the authoritative
  // server-side friend qualification, not a second hand-maintained rule.
  // getMutualFriendIds returns mutual-follow friends that are not blocked.
  return new Set(await getMutualFriendIds(actorId))
}

/**
 * Admin-only, read-only eligibility diagnosis for one target (and optionally one
 * initiating actor's friend-pool view). Mirrors `loadTargetPopulation` and the
 * per-actor exclusions inside `shunAttempt` field by field, so the diagnosis can
 * never disagree with the actual draw. Returns booleans + exclusion reasons
 * only — no email, phone or any other PII ever leaves this function.
 */
export async function diagnoseShunTarget(uid: number, actorUid?: number) {
  const user = await prisma.user.findFirst({
    where: { uid },
    select: { id: true, uid: true, status: true, isDeleted: true, permanentlyOptedOutAt: true,
      points: true, lastActiveAt: true, lastLoginAt: true, Profile: { select: { userId: true } } },
  })
  if (!user) return { found: false as const }
  const now = new Date()
  const day = shunDay(now)
  const rangeStart = new Date(now.getTime() - 6 * 86400000)
  const settingsRow = await prisma.shunMasterSettings.findUnique({ where: { id: 1 }, select: { config: true } })
  const config = settingsRow?.config ?? null
  const parsedConfig = validateShunConfig(config)

  const [receivedToday, receivedEver, checkins] = await Promise.all([
    prisma.shunMasterRound.count({ where: { victimId: user.id, day } }),
    prisma.shunMasterRound.count({ where: { victimId: user.id } }),
    prisma.checkIn.findMany({ where: { userId: user.id, checkinDateKey: { gte: shunDay(rangeStart), lte: day }, isMakeUp: false },
      select: { checkinDateKey: true } }),
  ])
  const activeDays = new Set(checkins.map((row) => row.checkinDateKey))
  for (const date of [user.lastActiveAt, user.lastLoginAt]) if (date && date >= rangeStart && date <= now) activeDays.add(shunDay(date))
  const tier = activityTier(activeDays.size)
  const effectiveConfig = parsedConfig || defaultShunConfig
  const configFellBack = !parsedConfig

  const victimCap = effectiveConfig.victimCap
  const reasons: string[] = []
  if (user.status !== 'ACTIVE') reasons.push('ACCOUNT_NOT_ACTIVE')
  if (user.isDeleted) reasons.push('ACCOUNT_DELETED')
  if (user.permanentlyOptedOutAt) reasons.push('PERMANENT_OPT_OUT')
  if (!user.Profile) reasons.push('NO_PROFILE')
  if (user.points <= 0) reasons.push('ZERO_BALANCE')
  if (receivedToday >= victimCap) reasons.push('DAILY_VICTIM_CAP_REACHED')
  const staticEligible = reasons.length === 0
  const inGlobalPool = staticEligible

  // Optional actor view: friendship recognition + this actor's friend-pool size.
  let actor: {
    found: boolean
    friendRecognized: boolean
    friendshipCreatedAt?: string
    actorBlockedByTarget?: boolean
    relatedAccountsExcluded?: boolean
    matchedToday?: number
    friendPoolSize: number
    friendChance: number
    fallbackReason: string | null
  } | null = null

  if (actorUid !== undefined) {
    const actorUser = await prisma.user.findFirst({ where: { uid: actorUid }, select: { id: true, uid: true } })
    if (!actorUser) {
      actor = { found: false, friendRecognized: false, friendPoolSize: 0,
        friendChance: effectiveConfig.friendChance, fallbackReason: 'ACTOR_NOT_FOUND' }
    } else {
      const link = await prisma.friendship.findFirst({
        where: { OR: [{ userAId: actorUser.id, userBId: user.id }, { userAId: user.id, userBId: actorUser.id }] },
        select: { createdAt: true },
      })
      const [blockRow, actorEmail, targetContact] = await Promise.all([
        prisma.block.findFirst({ where: { OR: [{ blockerId: actorUser.id, blockedId: user.id }, { blockerId: user.id, blockedId: actorUser.id }] }, select: { id: true } }),
        prisma.user.findUnique({ where: { id: actorUser.id }, select: { email: true, emailVerifiedAt: true, phone: true, phoneVerifiedAt: true } }),
        prisma.user.findUnique({ where: { id: user.id }, select: { email: true, emailVerifiedAt: true, phone: true, phoneVerifiedAt: true } }),
      ])
      let related = false
      if (actorEmail && targetContact) {
        related = Boolean(
          (actorEmail.emailVerifiedAt && targetContact.emailVerifiedAt && actorEmail.email && actorEmail.email === targetContact.email)
          || (actorEmail.phoneVerifiedAt && targetContact.phoneVerifiedAt && actorEmail.phone && actorEmail.phone === targetContact.phone),
        )
      }
      const matchedToday = await prisma.shunMasterRound.count({
        where: { actorId: actorUser.id, victimId: user.id, day } })
      // Friend-pool size as `shunAttempt` would compute it: every OTHER accepted
      // friend of the actor that currently passes the static eligibility gate.
      let friendPoolSize = 0
      if (effectiveConfig.friendChance > 0) {
        const friendIds = await loadFriendIds(actorUser.id)
        if (friendIds.size) {
          const rows = await prisma.$queryRaw<{ id: string }[]>`
            SELECT u.id FROM User u
            WHERE ${candidateAccount} AND ${hasSpendableBalance}
              AND u.id IN (${Prisma.join([...friendIds])})`
          friendPoolSize = rows.length
        }
      }
      actor = {
        found: true,
        friendRecognized: Boolean(link),
        ...(link ? { friendshipCreatedAt: link.createdAt.toISOString() } : {}),
        actorBlockedByTarget: Boolean(blockRow),
        relatedAccountsExcluded: related,
        matchedToday,
        friendPoolSize,
        friendChance: effectiveConfig.friendChance,
        // Why a 100% friendChance could still draw a stranger: the friend pool
        // the draw would have used, and the reason it would fall back.
        fallbackReason: friendPoolSize > 0 ? null
          : effectiveConfig.friendChance <= 0 ? 'FRIEND_CHANCE_OFF'
            : link ? 'POOL_EMPTY_AFTER_FILTERS' : 'NO_FRIENDS',
      }
    }
  }

  return {
    found: true as const,
    uid: user.uid,
    eligible: staticEligible,
    inGlobalPool,
    exclusionReasons: reasons,
    victimCap,
    receivedToday,
    receivedEver,
    permanentlyOptedOut: Boolean(user.permanentlyOptedOutAt),
    hasSpendableBalance: user.points > 0,
    activityTier: tier,
    activeDays: activeDays.size,
    configFellBack,
    actor,
  }
}

export class ShunError extends Error {
  /**
   * `details` carries machine-readable context for a few business rejections —
   * notably `SHUN_CLOSED`, where the page needs the live window and the next
   * opening instant even though the status request it holds may be stale.
   */
  constructor(public code: string, message: string, public status = 409,
    public details?: Record<string, unknown>) { super(message) }
}

async function settings(tx: Tx) {
  await tx.$queryRaw`SELECT id FROM ShunMasterSettings WHERE id = 1 FOR UPDATE`
  const state = await tx.shunMasterSettings.findUniqueOrThrow({ where: { id: 1 } })
  const config = validateShunConfig(state.config)
  if (!config) {
    // A stored config that fails validation silently falling back to the
    // defaults once caused "friendChance=100 did not work": the UI showed 100
    // from a stale request while every draw actually used the default 20.
    // Surface it loudly; the operator can then fix the stored JSON instead of
    // chasing random-number bugs that do not exist.
    console.error('[shun-master] stored settings failed validation; falling back to defaults',
      { rulesVersion: state.rulesVersion, config: state.config })
  }
  return { state, config: config || defaultShunConfig }
}

export async function shunTransaction<T>(callback: (tx: Tx) => Promise<T>) {
  for (let retry = 0; ; retry++) {
    try {
      return await prisma.$transaction(callback, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 })
    } catch (error) {
      if (retry >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError)
        || (error.code !== 'P2034' && !(error.code === 'P2010' && error.meta?.code === '1213'))) throw error
    }
  }
}

/**
 * V4.2.4 quota view for a set of potential victims.
 *
 * `victimCap` applies to ordinary takes only; one whole-site 任我顺 take is
 * tracked separately per victim. Rounds whose source cannot be proven (old
 * rows without an item-effect row) stay in the ordinary bucket: conservative
 * counting can never release extra quota on launch day.
 */
function exclusiveShunReady() {
  return canServiceExistingShunPack()
}

function shunReceiveQuota(tx: Tx, day: string, ids: readonly string[], reservations = true) {
  return readShunDailyReceiveQuota(tx, day, ids, {
    itemEffects: shunItemsFeatureEnabled(), exclusive: exclusiveShunReady(), reservations,
  })
}

async function chooseRandomChallengeFriend(tx: Tx, actorId: string, day: string, kind: ChallengeKind) {
  const [actor, friends, challenges] = await Promise.all([
    tx.user.findFirst({ where: { ...transactionAccount, id: actorId }, select: {
      email: true, emailVerifiedAt: true, phone: true, phoneVerifiedAt: true,
    } }),
    getMutualFriendIds(actorId, tx),
    tx.shunExclusiveChallenge.findMany({ where: { actorId, day, kind, attemptRefunded: false }, select: { targetId: true } }),
  ])
  if (!actor) throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)
  const excluded = new Set([actorId, ...challenges.map(row => row.targetId)])
  const ids = Array.from(new Set(friends)).filter(id => !excluded.has(id))
  if (!ids.length) throw new ShunError('FRIEND_UNAVAILABLE', '暂无符合挑战条件的好友，请稍后再试。')
  const linked: Prisma.UserWhereInput[] = [
    ...(actor.email && actor.emailVerifiedAt ? [{ email: actor.email, emailVerifiedAt: { not: null } }] : []),
    ...(actor.phone && actor.phoneVerifiedAt ? [{ phone: actor.phone, phoneVerifiedAt: { not: null } }] : []),
  ]
  const candidates = await tx.user.findMany({
    where: { ...transactionAccount, id: { in: ids }, points: { gte: challengeHold(kind).target }, NOT: linked },
    select: { id: true },
  })
  const candidateIds = candidates.map(row => row.id)
  const totals = await shunReceiveQuota(tx, day, candidateIds)
  const eligibleIds = candidateIds.filter(id => shunReceiveQuotaUsed(totals, id) < SHUN_DAILY_RECEIVE_LIMIT)
  if (!eligibleIds.length) throw new ShunError('FRIEND_UNAVAILABLE', '暂无符合挑战条件的好友，请稍后再试。')
  return eligibleIds[randomInt(eligibleIds.length)]
}

export async function shunStartExclusive(actorId: string, options: {
  targetId?: string; kind: ChallengeKind; choice: unknown; requestKey: string
}, clock = () => new Date()) {
  if (!isShunPackRuntimeReady() || !shunItemsFeatureEnabled() || process.env.SHUN_EXCLUSIVE_ENTRY_PAUSED === 'true') {
    throw new ShunError('DISABLED', '专属挑战暂未开放。')
  }
  return shunTransaction(async tx => {
    const { config } = await settings(tx)
    const now = clock()
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(options.requestKey) || !isShunChallengeChoice(options.kind, options.choice)) {
      throw new ShunExclusiveError('INVALID')
    }
    const openHours = shunOpenHoursState(config, now)
    // Pick once under the ordinary Shun settings lock; replay uses the already recorded target.
    const previous = options.targetId === undefined ? await tx.shunExclusiveChallenge.findUnique({
      where: { actorId_requestKey: { actorId, requestKey: options.requestKey } }, select: { targetId: true },
    }) : null
    if (options.targetId === undefined && !previous && (!config.enabled || !openHours.open)) {
      throw new ShunError('SHUN_CLOSED', shunClosedMessage(config), 409, { openHours })
    }
    const targetId = options.targetId ?? previous?.targetId ?? await chooseRandomChallengeFriend(tx, actorId, shunDay(now), options.kind)
    return openShunExclusiveChallenge(tx, { ...options, actorId, targetId }, now, async day => {
      if (!config.enabled || !openHours.open) throw new ShunError('SHUN_CLOSED', shunClosedMessage(config), 409, { openHours })
      const visible = await tx.user.findMany({ where: { ...transactionAccount, id: { in: [actorId, targetId] } },
        select: { id: true, email: true, phone: true, emailVerifiedAt: true, phoneVerifiedAt: true } })
      const actor = visible.find(row => row.id === actorId)
      const target = visible.find(row => row.id === targetId)
      if (!actor || !target || (actor.email && actor.email === target.email && actor.emailVerifiedAt && target.emailVerifiedAt)
        || (actor.phone && actor.phone === target.phone && actor.phoneVerifiedAt && target.phoneVerifiedAt)) {
        throw new ShunError('FRIEND_UNAVAILABLE', '暂时不能向这位好友发起挑战。')
      }
      const [a, b] = [actorId, targetId].sort()
      const friends = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT f.id FROM FriendFollow f JOIN FriendFollow r
        ON r.followerId = f.followedId AND r.followedId = f.followerId
        WHERE f.followerId = ${a} AND f.followedId = ${b} FOR UPDATE`
      const blocked = await tx.block.findFirst({
        where: { OR: [{ blockerId: actorId, blockedId: targetId }, { blockerId: targetId, blockedId: actorId }] },
        select: { blockerId: true },
      })
      if (!friends.length || blocked) throw new ShunError('FRIEND_UNAVAILABLE', '暂时不能向这位好友发起挑战。')
      const [legacyCount, challengeCount, activeVersion, pending] = await Promise.all([
        tx.shunMasterRound.count({ where: { actorId, day } }),
        tx.shunExclusiveChallenge.count({ where: { actorId, day, attemptRefunded: false } }),
        tx.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, select: { version: true, enabled: true } }),
        currentShunPending(tx, actorId, day),
      ])
      if (!activeVersion?.enabled) throw new ShunError('DISABLED', '专属挑战暂未开放。')
      if (pending) throw new ShunError('ITEM_PENDING', '请先取消已生效道具。')
      const earlierChallenge = await tx.shunExclusiveChallenge.count({
        where: { actorId, targetId, day, kind: options.kind, attemptRefunded: false },
      })
      const priorDefenses = await tx.shunDefenseReceipt.findMany({ where: { actorId, day }, select: { targetId: true } })
      if (earlierChallenge) throw new ShunError('FRIEND_UNAVAILABLE', '今天已向这位好友使用过这件挑战道具。')
      const totals = await shunReceiveQuota(tx, day, [targetId])
      if (shunReceiveQuotaUsed(totals, targetId) >= SHUN_DAILY_RECEIVE_LIMIT) {
        throw new ShunError('FRIEND_UNAVAILABLE', '暂无符合挑战条件的好友，请稍后再试。')
      }
      const usedExtra = legacyCount + challengeCount + priorDefenses.length >= config.attempts
      if (usedExtra) await moveShunExtraAttempts(tx, actorId, day, 0, 1)
      return { usedExtra, configVersion: activeVersion.version }
    })
  })
}

export async function shunAdvanceExclusive(id: string, action: { viewerId: string; choice: unknown; round: number } | null,
  clock = () => new Date()) {
  if (!canServiceExistingShunPack()) throw new ShunError('DISABLED', '专属挑战暂未开放。')
  return shunTransaction(async tx => {
    // Use the same clock and global lock as ordinary takes; a click waiting for
    // this lock cannot override a deadline that has already passed.
    await settings(tx)
    const now = clock()
    return advanceShunExclusiveChallenge(tx, id, now, action, async (actorId, day) => {
      const changed = await tx.shunItemDaily.updateMany({
        where: { userId: actorId, day, extraAttemptsUsed: { gt: 0 } },
        data: { extraAttemptsUsed: { decrement: 1 } },
      })
      if (changed.count !== 1) throw new Error('SHUN_EXTRA_REFUND_MISSING')
    }, async targetId => {
      // Recheck actual losses under the same lock; never double count our own reservation.
      const quota = await shunReceiveQuota(tx, shunDay(now), [targetId], false)
      return shunReceiveQuotaUsed(quota, targetId) < SHUN_DAILY_RECEIVE_LIMIT
    })
  })
}

async function receiveQuotas(tx: Pick<Tx, 'shunMasterRound' | 'shunItemRoundEffect' | 'shunExclusiveChallenge'>, day: string, ids: string[]) {
  if (!ids.length) return { normal: new Map<string, number>(), targetUsed: new Set<string>() }
  const [rounds, targetEffects] = await Promise.all([
    tx.shunMasterRound.findMany({ where: { day, victimId: { in: ids } }, select: { id: true, victimId: true } }),
    tx.shunItemRoundEffect.findMany({
      where: { code: 'TARGET_FRIEND', round: { day, victimId: { in: ids } } },
      select: { roundId: true },
    }),
  ])
  const targetRounds = new Set(targetEffects.map((effect) => effect.roundId))
  const normal = new Map<string, number>()
  const targetUsed = new Set<string>()
  for (const round of rounds) {
    if (targetRounds.has(round.id)) {
      targetUsed.add(round.victimId)
    } else {
      normal.set(round.victimId, (normal.get(round.victimId) ?? 0) + 1)
    }
  }
  return { normal, targetUsed }
}

async function lockAccounts(tx: Tx, ids: string[]) {
  const accounts = await tx.$queryRaw<Array<{ id: string; points: number }>>`
    SELECT id, points FROM User WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
  return new Map(accounts.map(({ id, points }) => [id, points]))
}

async function ledger(tx: Tx, id: string, userId: string, before: number, delta: number,
  kind: 'take' | 'recover' | 'compensate' | 'bonus' | 'defense' | 'card-subsidy' | 'card-revoke', reversal?: string) {
  if (!delta) return
  const after = before + delta
  if (after < 0 || after > 2147483647) throw new ShunError('BALANCE', '目前无法完成挂号费结算，请稍后重试。')
  const action = kind === 'take' ? 'SHUN_STEAL' : kind === 'recover' ? 'SHUN_RECOVERY'
    : kind === 'bonus' || kind === 'card-subsidy' || kind === 'card-revoke' ? 'SHUN_BONUS' : 'SHUN_COMPENSATION'
  const entry = {
    userId, action: kind === 'defense' ? 'SHUN_STEAL' as const : action, businessKey: `shun:${id}:${kind}:${userId}`,
    // Point history is user-visible. Keep opponent identifiers out of the description.
    reason: kind === 'defense' ? '顺大师 · 对不起，谢谢' : kind === 'take' ? '顺大师 · 顺取' : kind === 'recover' ? '顺大师 · 追回'
      : kind === 'card-subsidy' ? '碌卡系统补贴' : kind === 'card-revoke' ? '碌卡系统补贴撤回'
      : kind === 'bonus' ? '顺大师 · 额外奖励' : '顺大师 · 平台补偿',
    reversalOfBusinessKey: reversal,
  } as const
  const posted = delta > 0
    ? await awardRegistrationFee(tx, { ...entry, requestedAmount: delta })
    : await consumeRegistrationFee(tx, { ...entry, amount: -delta })
  if (posted.duplicate || posted.totalPoints !== after) throw new Error('SHUN_LEDGER_CONFLICT')
}

/** Revoke a card subsidy to the platform, never to the victim. As with the
 * existing capture debit, already-spent balance is never sent negative.
 * Only new round effects bear the subsidy marker; legacy takes are untouched. */
async function revokeShunCardSubsidy(tx: Tx, round: Round, remainingBalance: number) {
  if (!shunItemsFeatureEnabled() || round.amount < 1 || round.amount > 7 || remainingBalance <= 0) return
  const card = await tx.shunItemRoundEffect.findUnique({
    where: { roundId_code: { roundId: round.id, code: 'DOUBLE_AMOUNT' } },
    select: { amount: true, compensation: true },
  })
  if (card?.amount !== round.amount || card.compensation !== round.amount) return
  // User.points already excludes escrowed fees; do not subtract them twice.
  const reversal = Math.min(card.compensation, remainingBalance)
  if (reversal) await ledger(tx, round.id, round.actorId, remainingBalance, -reversal, 'card-revoke',
    ['shun', round.id, 'card-subsidy', round.actorId].join(':'))
}

function notify(tx: Tx, id: string, recipientId: string, title: string, content: string, kind: string, link?: string) {
  return createNotificationWithDb(tx, { data: {
    type: 'SYSTEM', recipientId, title, content,
    link: link ?? `/shun-master?record=${id}${kind === 'recover-actor' ? '&side=out' : ''}`,
    key: `shun:${id}:${kind}`,
  } })
}
async function present(tx: Tx, round: Round, side: 'out' | 'in', hasLetter = false, hasCaptureLetter = false) {
  const visible = side === 'out' || round.result !== null
  const effects = shunItemsFeatureEnabled() ? await tx.shunItemRoundEffect.findMany({
    where: { roundId: round.id },
    select: { code: true, amount: true, compensation: true },
  }) : []
  const card = effects.find(effect => effect.code === 'DOUBLE_AMOUNT')
  const subsidy = side === 'out' && card?.amount === round.amount && card.compensation === round.amount && round.amount <= 7
    ? card.compensation : 0
  const outcomes = round.result ? effects.filter(effect => ['RETRY_CAPTURE', 'REVENGE'].includes(effect.code))
    .map(({ code, amount }) => ({ code, amount })) : []
  // Attack effects are intentionally visible on both sides: they describe what
  // happened, never who did it. The actor's identity stays anonymous.
  const attackCodes = effects.filter((effect) => (SHUN_ATTACK_CODES as readonly string[]).includes(effect.code))
    .map((effect) => effect.code)
  return {
    id: round.id, amount: round.amount + subsidy, recovered: round.recovered, result: round.result,
    ...(subsidy ? { takenAmount: round.amount, cardSubsidy: subsidy } : {}),
    createdAt: round.createdAt, goldenUntil: round.goldenUntil, canCapture: hasShunCaptureSnapshot(round.candidates),
    usedItems: attackCodes.map((code) => ({ code, name: SHUN_ITEM_CATALOG[code as ShunAttackCode].name })),
    // The platform bonus is part of the capturer's own settlement view. It is
    // never shown to anybody else and never leaks into the caught player's copy.
    bonusAwarded: round.bonusAwarded,
    ...(outcomes.length ? { itemOutcomes: outcomes } : {}),
    person: visible ? await shunPerson(tx, side === 'out' ? round.victimId : round.actorId) : null,
    // Recipient-side flag only: the sender never learns whether a letter exists
    // from anybody else's view, and it is derived from an ownership-scoped query.
    ...(side === 'in' ? { hasLetter } : {}),
    // Capturer-side flag on both projections: on 「我顺了谁」 it is the actor's
    // own note, and on 「谁顺了我」 it is the viewer's own note about the failed
    // attempt they just caught. It is always computed from `senderId = viewer`,
    // so it can never reveal anybody else's note.
    hasCaptureLetter,
  }
}

export async function shunStatus(userId: string, includeWebLedger = false) {
  const serverNow = new Date()
  const day = shunDay(serverNow)
  const window = includeWebLedger ? getRegistrationFeeHistoryWindow({ range: 'today', now: serverNow }) : undefined
  const summary = window?.start && window.end ? await prisma.$queryRaw<Array<{ taken: bigint | string | number; lost: bigint | string | number; recovered: bigint | string | number }>>`SELECT
    COALESCE(SUM(CASE WHEN points > 0 AND (action = 'SHUN_STEAL' OR (action = 'SHUN_BONUS' AND businessKey LIKE 'shun:%:card-subsidy:%')) THEN points ELSE 0 END), 0) AS taken,
    COALESCE(SUM(CASE WHEN action = 'SHUN_STEAL' AND points < 0 THEN -points ELSE 0 END), 0) AS lost,
    COALESCE(SUM(CASE WHEN action IN ('SHUN_RECOVERY', 'SHUN_COMPENSATION') AND points > 0 THEN points ELSE 0 END), 0) AS recovered
    FROM PointLog WHERE userId = ${userId} AND createdAt >= ${window.start} AND createdAt < ${window.end}
    AND action IN ('SHUN_STEAL', 'SHUN_RECOVERY', 'SHUN_COMPENSATION', 'SHUN_BONUS')` : []
  const [state, account, attempts, itemDaily, challengesUsed, receive] = await Promise.all([
    prisma.shunMasterSettings.findUnique({ where: { id: 1 } }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true, permanentlyOptedOutAt: true } }),
    prisma.shunMasterRound.count({ where: { actorId: userId, day } }),
    shunItemsFeatureEnabled() ? prisma.shunItemDaily.findUnique({ where: { userId_day: { userId, day } } }) : null,
    exclusiveShunReady() ? prisma.shunExclusiveChallenge.count({ where: { actorId: userId, day, attemptRefunded: false } }) : 0,
    shunReceiveQuota(prisma, day, [userId], false),
  ])
  const config = validateShunConfig(state?.config) || defaultShunConfig
  const optedOut = account.permanentlyOptedOutAt !== null
  const defensesUsed = exclusiveShunReady() ? await prisma.shunDefenseReceipt.count({ where: { actorId: userId, day } }) : 0
  const ordinaryRemaining = Math.max(0, config.attempts - attempts - challengesUsed - defensesUsed)
  const extraRemaining = shunExtraRemaining(itemDaily)
  const heldBalance = includeWebLedger && exclusiveShunReady() ? await readShunHeld(prisma, userId) : 0
  return { enabled: config.enabled, optedOut,
    balance: account.points,
    remaining: ordinaryRemaining + extraRemaining,
    ...(includeWebLedger ? { heldBalance, ordinaryUsed: config.attempts - ordinaryRemaining, ordinaryRemaining, extraRemaining,
      ...(summary[0] ? { todayLedger: { taken: Number(summary[0].taken), lost: Number(summary[0].lost), recovered: Number(summary[0].recovered) } } : {}),
    } : {}),
    received: receive.actual.get(userId) ?? 0, attempts: config.attempts,
    victimCap: config.victimCap, goldenMinutes: config.goldenMinutes,
    // V4.2.4: the 任我顺 allowance is per victim and shared by the whole site.
    targetFriendVictimCap: 1, totalVictimCap: SHUN_DAILY_RECEIVE_LIMIT,
    // The page renders the closed state and its copy from this snapshot alone,
    // so a window changed in the admin panel shows up without a redeploy.
    openHours: shunOpenHoursState(config, serverNow),
    serverNow }
}

/**
 * Cheap recency bucket for the look-matching only.
 *
 * The authoritative activity tier still comes from `activityTier(check-in days)`
 * and is what the victim lottery uses; decoys only need a comparable signal, and
 * re-deriving tiers for every candidate would add a check-in scan to the
 * settlement transaction.
 */
function recencyTier(lastActiveAt: Date | null) {
  if (!lastActiveAt) return 0
  const days = (Date.now() - lastActiveAt.getTime()) / 86_400_000
  if (days <= 1) return 4
  if (days <= 3) return 3
  if (days <= 7) return 2
  if (days <= 30) return 1
  return 0
}

function decoyCandidate(row: { id: string; avatarUrl: string | null; lastActiveAt: Date | null }): DecoyCandidate {
  return {
    id: row.id,
    hasAvatar: typeof row.avatarUrl === 'string' && row.avatarUrl.length > 0,
    tier: recencyTier(row.lastActiveAt),
    lastActiveAt: row.lastActiveAt ? row.lastActiveAt.getTime() : 0,
  }
}

/**
 * Loads the three decoy pools with bounded, indexed queries (one friendship
 * lookup for the victim, one ordered recency scan, one random fallback) and
 * hands them to the pure selector. Never scans the whole user table and never
 * touches the ledger, so the settlement transaction stays short.
 */
async function selectDecoys(tx: Tx, input: {
  actorId: string; victimId: string; actorHasAvatar: boolean; actorTier: number; count?: number; keepIds?: string[]
}) {
  const links = await tx.friendship.findMany({
    where: { OR: [{ userAId: input.victimId }, { userBId: input.victimId }] },
    select: { userAId: true, userBId: true }, take: 500,
  })
  const friendIds = [...new Set(links.map((link) => link.userAId === input.victimId ? link.userBId : link.userAId))]
  const excluded = [...new Set([input.actorId, input.victimId, ...(input.keepIds ?? [])])]
  const rows = Prisma.sql`
    SELECT u.id, u.avatarUrl, u.lastActiveAt FROM User u
  `
  const friends = friendIds.length
    ? await tx.$queryRaw<Array<{ id: string; avatarUrl: string | null; lastActiveAt: Date | null }>>`
        ${rows} WHERE u.id IN (${Prisma.join(friendIds)}) AND ${candidateAccount} LIMIT 200`
    : []
  const active = await tx.$queryRaw<Array<{ id: string; avatarUrl: string | null; lastActiveAt: Date | null }>>`
    ${rows} WHERE ${candidateAccount} AND u.id NOT IN (${Prisma.join(excluded)})
    ORDER BY u.lastActiveAt DESC LIMIT 60`
  const fallback = await tx.$queryRaw<Array<{ id: string; avatarUrl: string | null; lastActiveAt: Date | null }>>`
    ${rows} WHERE ${candidateAccount} AND u.id NOT IN (${Prisma.join(excluded)})
    ORDER BY SHA2(CONCAT(${randomBytes(16).toString('hex')}, u.id), 256) LIMIT 12`
  return pickDecoys({
    friends: friends.map(decoyCandidate),
    active: active.map(decoyCandidate),
    fallback: fallback.map(decoyCandidate),
  }, { id: input.actorId, hasAvatar: input.actorHasAvatar, tier: input.actorTier }, input.count ?? 2, randomInt, excluded)
}

/**
 * Settles one take.
 *
 * `clock` is the single source of the server's authoritative time and is read
 * again *inside* the settlement transaction: a request that was accepted at
 * 22:59:59 but reaches the settlement section after 23:00:00 is judged against
 * the instant the qualification checks actually run. Tests inject a frozen
 * clock here instead of relying on the machine's real time.
 */
export type ShunAttemptOptions = { friendId?: string; items?: readonly ShunAttackCode[] }

/**
 * `optionsOrFriend` keeps the old four-string-argument callers working. New
 * clients pass `{ friendId, items }`; an explicit `items` array (including the
 * empty one) means "use exactly this combination" and never falls back to a
 * stale pending selection.
 */
function presentShunDefense(row: { id: string; reflected: number; createdAt: Date }) {
  return { outcome: 'DEFENDED' as const, id: row.id, reflected: row.reflected, createdAt: row.createdAt }
}

export async function shunAttempt(actorId: string, requestId: string, clock: () => Date = () => new Date(), optionsOrFriend?: string | ShunAttemptOptions) {
  const legacyFriendId = typeof optionsOrFriend === 'string' ? optionsOrFriend : undefined
  const options = typeof optionsOrFriend === 'string' ? undefined : optionsOrFriend
  const targetFriendId = options?.friendId ?? legacyFriendId
  const explicitItems = options?.items !== undefined
  const requestedCodes = explicitItems ? normalizeAttackCodes(options.items) : targetFriendId ? ['TARGET_FRIEND' as const] : undefined
  if (explicitItems && !requestedCodes) throw new ShunError('COMBO_INVALID', '道具组合无效，请重新选择。')
  if (requestedCodes && targetFriendId && !requestedCodes.includes('TARGET_FRIEND')) {
    throw new ShunError('COMBO_INVALID', '指定好友需要选择任我顺。')
  }
  if (requestedCodes && !targetFriendId && requestedCodes.includes('TARGET_FRIEND')) {
    throw new ShunError('COMBO_INVALID', '任我顺需要先选择一位好友。')
  }
  const now = clock()
  const day = shunDay(now)
  // V4.2.4 latency trace: stage offsets only, no user id, balance or random
  // result. The request id is the same one the client keeps for retries.
  const traceStarted = Date.now()
  const trace: Record<string, number> = {}
  const mark = (stage: string) => { trace[stage] = Date.now() - traceStarted }
  // Captured for the post-commit badge refresh of both sides of the transfer.
  let victimId: string | null = null
  const rangeStart = new Date(`${shunDay(new Date(now.getTime() - 6 * 86_400_000))}T00:00:00+08:00`)
  // Read-only snapshot, taken before the settlement transaction so that the
  // serialised section (settings lock, account locks, ledger) stays short even
  // when many players click at once.
  const [population, friendIds] = await Promise.all([
    loadTargetPopulation(rangeStart, day, now),
    loadFriendIds(actorId),
  ])
  mark('population+friends')
  const result = await shunTransaction(async (tx) => {
    const { config } = await settings(tx)
    mark('settings')
    const previous = await tx.shunMasterRound.findUnique({ where: { actorId_requestId: { actorId, requestId } } })
    // A replay of a completed request must never take a second fee, and must
    // never reopen the letter decision either.
    if (previous) {
      if (targetFriendId && previous.victimId !== targetFriendId) {
        throw new ShunError('FRIEND_UNAVAILABLE', '暂不可顺取。')
      }
      if (requestedCodes && shunItemsFeatureEnabled()) {
        const persisted = (await tx.shunItemRoundEffect.findMany({
          where: { roundId: previous.id, code: { in: [...SHUN_ATTACK_CODES] } }, select: { code: true },
        })).map((effect) => effect.code as ShunAttackCode).sort((a, b) => SHUN_ATTACK_CODES.indexOf(a) - SHUN_ATTACK_CODES.indexOf(b))
        const canonical = [...requestedCodes].sort((a, b) => SHUN_ATTACK_CODES.indexOf(a) - SHUN_ATTACK_CODES.indexOf(b))
        if (persisted.length !== canonical.length || canonical.some((code, index) => persisted[index] !== code)) {
          throw new ShunError('REQUEST_CONFLICT', '同一请求使用了不同的道具组合，请重试。')
        }
      }
      return present(tx, previous, 'out')
    }
    if (exclusiveShunReady()) {
      const priorDefense = await tx.shunDefenseReceipt.findUnique({ where: { actorId_requestId: { actorId, requestId } } })
      if (priorDefense) {
        const priorCodes = Array.isArray(priorDefense.attackCodes) ? [...priorDefense.attackCodes].sort() : []
        if ((targetFriendId && priorDefense.targetId !== targetFriendId)
          || (requestedCodes && JSON.stringify([...requestedCodes].sort()) !== JSON.stringify(priorCodes))) {
          throw new ShunError('REQUEST_CONFLICT', '同一请求不能更改原有对象或道具。')
        }
        return presentShunDefense(priorDefense)
      }
    }
    if (targetFriendId && !shunItemsFeatureEnabled()) throw new ShunError('FRIEND_UNAVAILABLE', '暂不可顺取。')
    if (!config.enabled) throw new ShunError('DISABLED', '顺大师暂未开放。')
    // Authoritative opening-hours gate. Re-read inside the transaction (not the
    // pre-transaction snapshot) so a boundary crossing cannot be bypassed, and
    // placed before any other work so a closed request touches nothing: no
    // round, no ledger entry, no daily attempt, no notification, no bonus roll.
    const settledAt = clock()
    const openHours = shunOpenHoursState(config, settledAt)
    if (!openHours.open) {
      throw new ShunError('SHUN_CLOSED', shunClosedMessage(config), 409, { openHours })
    }
    // Authoritative server-side gate: a permanently opted-out actor can never
    // start a new take, even by replaying an old request id or calling the API
    // directly with the button hidden in the UI.
    const optedOut = await tx.user.findFirst({ where: { id: actorId, permanentlyOptedOutAt: { not: null } }, select: { id: true } })
    if (optedOut) throw new ShunError('OPTED_OUT', '你已永久退出顺大师，无法继续顺取。', 403)
    const actor = await tx.user.findFirst({ where: { id: actorId, ...transactionAccount },
      select: { email: true, phone: true, emailVerifiedAt: true, phoneVerifiedAt: true, avatarUrl: true, lastActiveAt: true } })
    if (!actor) throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)
    const played = await tx.shunMasterRound.findMany({ where: { actorId, day }, select: { victimId: true } })
    const itemDaily = shunItemsFeatureEnabled()
      ? await tx.shunItemDaily.findUnique({ where: { userId_day: { userId: actorId, day } } })
      : null
    const exclusiveAttempts = exclusiveShunReady() ? await tx.shunExclusiveChallenge.findMany({
      where: { actorId, day, attemptRefunded: false }, select: { targetId: true },
    }) : []
    const defenseAttempts = exclusiveShunReady() ? await tx.shunDefenseReceipt.findMany({
      where: { actorId, day }, select: { targetId: true },
    }) : []
    const usesExtra = played.length + exclusiveAttempts.length + defenseAttempts.length >= config.attempts
    if (usesExtra && shunExtraRemaining(itemDaily) === 0) {
      throw new ShunError('LIMIT', '今日收工，明天继续！')
    }
    const blocks = await tx.block.findMany({ where: { OR: [{ blockerId: actorId }, { blockedId: actorId }] },
      select: { blockerId: true, blockedId: true } })
    const quotaIds = [...new Set([...population.map((target) => target.id), ...played.map((round) => round.victimId)])]
    const [quotas, sharedQuota] = await Promise.all([receiveQuotas(tx, day, quotaIds), shunReceiveQuota(tx, day, quotaIds)])
    mark('quotas+blocks')
    const hitsByUser = quotas.normal
    if (shunItemsFeatureEnabled()) {
      const revenges = await tx.shunItemRoundEffect.findMany({
        where: revengeReceivedWhere(day), select: { round: { select: { actorId: true } } },
      })
      for (const { round } of revenges) hitsByUser.set(round.actorId, (hitsByUser.get(round.actorId) ?? 0) + 1)
    }
    const baseExcluded = new Set([actorId, ...played.map((round) => round.victimId), ...exclusiveAttempts.map(row => row.targetId), ...defenseAttempts.map(row => row.targetId),
      ...blocks.map((block) => block.blockerId === actorId ? block.blockedId : block.blockerId)])
    const excluded = new Set([...baseExcluded,
      ...[...hitsByUser].filter(([, count]) => count >= config.victimCap).map(([id]) => id)])
    const linked = [
      ...(actor.email && actor.emailVerifiedAt ? [{ email: actor.email, emailVerifiedAt: { not: null } }] : []),
      ...(actor.phone && actor.phoneVerifiedAt ? [{ phone: actor.phone, phoneVerifiedAt: { not: null } }] : []),
    ]
    const relatedAccounts = new Set(linked.length
      ? (await tx.user.findMany({ where: { OR: linked }, select: { id: true } })).map(({ id }) => id)
      : [])
    const sharedCapped = new Set(quotaIds.filter(id => shunReceiveQuotaUsed(sharedQuota, id) >= SHUN_DAILY_RECEIVE_LIMIT))
    const targetExclusions = new Set([...excluded, ...relatedAccounts, ...sharedCapped])
    // The population and its activity tiers were read before the transaction;
    // only the per-actor exclusions and the victim verification stay serialised.
    const eligibleTargets = population.filter((target) => !targetExclusions.has(target.id))
    // 任我顺 uses its own whole-site allowance: a friend at the ordinary cap is
    // still eligible, but only until the single shared 任我顺 slot is taken.
    const targeted = targetFriendId ? population.find((target) => target.id === targetFriendId
      && friendIds.has(target.id) && !sharedCapped.has(target.id) && !relatedAccounts.has(target.id)
      && !played.some(round => round.victimId === target.id) && !defenseAttempts.some(round => round.targetId === target.id)
      && !blocks.some(block => block.blockerId === target.id || block.blockedId === target.id)) : undefined
    if (targetFriendId && (!targeted || quotas.targetUsed.has(targetFriendId))) {
      throw new ShunError('FRIEND_UNAVAILABLE', '这位好友今天暂时不能再顺取啦，换一位好友试试吧。')
    }
    if (!eligibleTargets.length && !targeted) {
      const funded = await tx.user.count({ where: { ...transactionAccount, points: { gt: 0 } } })
      await tx.userOperationLog.create({ data: { userId: actorId, category: 'SHUN_MASTER', action: 'NO_TARGET',
        summary: '没有符合条件的顺取目标', source: 'WEB', operatorType: 'USER',
        metadata: { funded, capped: [...hitsByUser].filter(([, count]) => count >= config.victimCap).length,
          blocked: blocks.length, linked: relatedAccounts.size, previouslyMatched: played.length } } })
      return null
    }
    // Friend-first pool: a subset of the very same eligible set, so balance,
    // daily cap, blocks, related accounts, already-hit targets and every other
    // existing rule keep applying. Only the draw order changes; when it holds
    // nobody the attempt falls back to the global pool and the exact reason is
    // recorded on the round so "100% friendChance drew a stranger" is always
    // diagnosable from data instead of guesswork.
    const friendPool = config.friendChance > 0 && friendIds.size
      ? eligibleTargets.filter((target) => friendIds.has(target.id))
      : []
    const friendPoolUsed = !targeted && friendPool.length > 0 && friendPoolDraw(config.friendChance, randomInt)
    const friendPoolFallback = targeted || friendPoolUsed ? null : friendPool.length > 0
      ? 'DICE_LOSS'
      : config.friendChance <= 0 ? 'FRIEND_CHANCE_OFF'
        : friendIds.size === 0 ? 'NO_FRIENDS' : 'POOL_EMPTY_AFTER_FILTERS'
    const victim = targeted ?? pickStratified(friendPoolUsed ? friendPool : eligibleTargets, config.weights, randomInt)
    if (!victim) {
      await tx.userOperationLog.create({ data: { userId: actorId, category: 'SHUN_MASTER', action: 'NO_TARGET',
        summary: '没有符合条件的顺取目标', source: 'WEB', operatorType: 'USER',
        metadata: { reason: 'NO_ELIGIBLE_TIER', eligible: eligibleTargets.length,
          friendPoolSize: friendPool.length, friendPoolFallback } } })
      return null
    }
    const accounts = await lockAccounts(tx, [actorId, victim.id])
    mark('account-locks')
    victimId = victim.id
    const actorBalance = accounts.get(actorId)
    const victimBalance = accounts.get(victim.id)
    if (actorBalance === undefined || actorBalance < 0 || victimBalance === undefined || victimBalance <= 0 || shunDay(settledAt) !== day
      || await tx.user.count({ where: { ...transactionAccount, id: { in: [actorId, victim.id] } } }) !== 2) {
      if (targeted) throw new ShunError('FRIEND_UNAVAILABLE', '暂不可顺取。')
      throw new ShunError('BALANCE', '账户状态或结算日期已变化，顺取次数未扣除。')
    }
    // Re-check quotas while the victim row is locked: two 任我顺 requests from
    // different actors can both pass the pre-lock read above, but only the
    // first one may consume the single whole-site allowance.
    const [quotaNow, sharedNow] = await Promise.all([receiveQuotas(tx, day, [victim.id]), shunReceiveQuota(tx, day, [actorId, victim.id])])
    if (shunReceiveQuotaUsed(sharedNow, victim.id) >= SHUN_DAILY_RECEIVE_LIMIT) {
      throw new ShunError('RECEIVE_LIMIT', '这位好友今天的被顺次数已达上限。')
    }
    if (targeted && quotaNow.targetUsed.has(victim.id)) {
      throw new ShunError('FRIEND_UNAVAILABLE', '这位好友今天暂时不能再顺取啦，换一位好友试试吧。')
    }
    if (!targeted && shunItemsFeatureEnabled()) {
      const revengeHits = await tx.shunItemRoundEffect.count({
        where: revengeReceivedWhere(day, victim.id),
      })
      if ((quotaNow.normal.get(victim.id) ?? 0) + revengeHits >= config.victimCap) {
        throw new ShunError('NO_TARGET', '这位好友今天的普通被顺取次数已用完，今日次数不会扣除。')
      }
    }
    if (targeted) {
      const [userAId, userBId] = [actorId, victim.id].sort()
      const friendship = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT f.id FROM FriendFollow f JOIN FriendFollow r
        ON r.followerId = f.followedId AND r.followedId = f.followerId
        WHERE f.followerId = ${userAId} AND f.followedId = ${userBId} FOR UPDATE`
      const blocked = await tx.block.findFirst({
        where: { OR: [{ blockerId: actorId, blockedId: victim.id }, { blockerId: victim.id, blockedId: actorId }] },
        select: { blockerId: true },
      })
      if (!friendship.length || blocked) throw new ShunError('FRIEND_UNAVAILABLE', '暂不可顺取。')
    }
    const rolled = weightedIndex(config.probabilities) + 1
    const pending = shunItemsFeatureEnabled() ? await currentShunPending(tx, actorId, day) : null
    if (targeted && pending && !explicitItems) throw new ShunError('ITEM_PENDING', '请先取消待生效道具。')
    // Explicit combinations are authoritative. Legacy callers (old clients,
    // old box flow) keep the single pending / implicit 任我顺 behaviour.
    const codes: ShunAttackCode[] = requestedCodes ? [...requestedCodes]
      : targeted ? ['TARGET_FRIEND']
        : pending && (SHUN_ATTACK_CODES as readonly string[]).includes(pending.code) ? [pending.code as ShunAttackCode]
          : []
    if (codes.length && !shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
    const combo: ShunCombo = resolveShunCombo(codes)
    const activeItems = codes.length ? await tx.shunItemConfigVersion.findFirst({
      orderBy: { version: 'desc' }, include: { definitions: { where: { code: { in: codes }, enabled: true } } },
    }) : null
    const enabledCodes = activeItems?.enabled ? activeItems.definitions.map((definition) => definition.code as ShunAttackCode) : []
    const unavailable = codes.filter((code) => !enabledCodes.includes(code))
    if (unavailable.length) throw new ShunError('ITEM_STOCK', `${SHUN_ITEM_CATALOG[unavailable[0]].name}暂不可使用，请重新选择。`)
    const inventories = codes.length
      ? await tx.shunItemInventory.findMany({ where: { userId: actorId, code: { in: codes } } })
      : []
    for (const code of codes) {
      const balance = inventories.find((row) => row.code === code)
      const reserved = pending?.code === code ? (balance?.pending ?? 0) : 0
      if ((balance?.available ?? 0) + reserved < 1) {
        throw new ShunError('ITEM_STOCK', `${SHUN_ITEM_CATALOG[code].name}库存不足，请重新选择。`)
      }
    }
    // An explicitly empty or different combination must not silently use an
    // older box reservation. Release it in the same transaction as the take.
    if (pending && !codes.includes(pending.code as ShunAttackCode)) {
      await releaseShunPending(tx, pending, day, `expire:${pending.reservationId}`)
    }
    const defender = exclusiveShunReady() && shunItemsFeatureEnabled() ? await tx.shunItemInventory.findUnique({
      where: { userId_code: { userId: victim.id, code: 'SORRY_THANK_YOU' } }, select: { available: true },
    }) : null
    if (defender && defender.available > 0) {
      const version = activeItems ?? await tx.shunItemConfigVersion.findFirst({
        orderBy: { version: 'desc' }, select: { enabled: true, version: true },
      })
      if (version?.enabled) {
        const reflected = drawShunDefense(actorBalance)
          if (reflected > 0 && shunReceiveQuotaUsed(sharedNow, actorId) >= SHUN_DAILY_RECEIVE_LIMIT) {
            throw new ShunError('RECEIVE_LIMIT', '今日被顺次数已达上限，这次反顺未发生，道具和次数未扣除。')
          }
        const receipt = await tx.shunDefenseReceipt.create({ data: {
          actorId, targetId: victim.id, requestId, day, reflected, attackCodes: codes, createdAt: settledAt,
        } })
        const movement = await postShunItemMovement(tx, {
          userId: victim.id, code: 'SORRY_THANK_YOU', type: 'USED',
          requestKey: 'defense:' + receipt.id, day, configVersion: version.version,
        })
        if (movement.duplicate) throw new Error('SHUN_DEFENSE_RECEIPT_CONFLICT')
        // No original transfer or legacy capture round is created. Items whose
        // effects require a successful take keep their existing pending/stock.
        await ledger(tx, receipt.id, actorId, actorBalance, -reflected, 'defense')
        await ledger(tx, receipt.id, victim.id, victimBalance, reflected, 'defense')
        if (usesExtra) await moveShunExtraAttempts(tx, actorId, day, 0, 1)
        await notify(tx, receipt.id, victim.id, '对不起，谢谢',
          '道具已自动生效：免除本次损失，并反顺 ' + reflected + ' 挂号费。', 'defense-target', '/shun-master?defense=' + receipt.id)
        return presentShunDefense(receipt)
      }
    }
    const { amount, subsidy, total } = shunTakeAmounts(rolled, victimBalance, combo.doubleAmount)
    if (subsidy && exclusiveShunReady()) {
      const headroom = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { shunEscrowHeadroom: true } })
      if (actorBalance + total + headroom.shunEscrowHeadroom > 2147483647) {
        throw new ShunError('BALANCE', '目前无法完成挂号费结算，请稍后重试。')
      }
    }
    // Decoys are chosen from the victim's friends first, then from recently
    // active accounts, always preferring the same public look as the real actor
    // so the true answer cannot be spotted by avatar or activity alone.
    const selectedDecoys = await selectDecoys(tx, {
      actorId, victimId: victim.id, actorHasAvatar: !!actor.avatarUrl,
      actorTier: recencyTier(actor.lastActiveAt), count: combo.decoyCount,
    })
    mark('decoys')
    if (selectedDecoys.length === 0) {
      await tx.userOperationLog.create({ data: { userId: actorId, category: 'SHUN_MASTER', action: 'NO_TARGET',
        summary: '候选不足，未扣除挂号费', source: 'WEB', operatorType: 'USER', metadata: { reason: 'INSUFFICIENT_DECOYS' } } })
      return null
    }
    const candidates = buildShunCaptureSnapshot(actorId, victim.id, selectedDecoys, randomInt)
    if (!hasShunCaptureSnapshot(candidates) || candidates.length !== 1 + selectedDecoys.length) {
      throw new Error('SHUN_CAPTURE_SNAPSHOT_INVARIANT')
    }
    // An Ambush with too few distinct decoys does not consume stock. Release
    // its reservation (if any) while retaining all other stacked item effects.
    const effectiveCodes = codes.filter((code) => code !== 'EXTRA_SUSPECT' || selectedDecoys.length === combo.decoyCount)
    if (pending?.code === 'EXTRA_SUSPECT' && codes.includes('EXTRA_SUSPECT') && !effectiveCodes.includes('EXTRA_SUSPECT')) {
      await releaseShunPending(tx, pending, day, `expire:${pending.reservationId}`)
    }
    const round = await tx.shunMasterRound.create({ data: {
      actorId, victimId: victim.id, requestId, day, rolled, amount, createdAt: now,
      goldenUntil: new Date(now.getTime() + config.goldenMinutes * 60000), candidates,
      goldenDecoyId: selectedDecoys[0],
      // Match-source audit for the admin-only statistics. Never exposed to a
      // player, never part of a notification or a letter.
      friendHit: friendPoolUsed, victimTier: victim.tier,
      friendPoolSize: friendPool.length,
      friendPoolFallback,
      // The transfer is settled now; the victim is told once the actor decides
      // whether to write, or when this window expires (server-side sweep).
      notifyStatus: SHUN_NOTIFY_STATUS.pending,
      notifyDueAt: new Date(now.getTime() + SHUN_NOTIFY_WINDOW_MS),
    } })
    await tx.shunMasterSettings.update({ where: { id: 1 }, data: { reserved: { increment: amount } } })
    await ledger(tx, round.id, actorId, actorBalance, amount, 'take')
    await ledger(tx, round.id, victim.id, victimBalance, -amount, 'take')
    if (subsidy) await ledger(tx, round.id, actorId, actorBalance + amount, subsidy, 'card-subsidy')
    if (activeItems) {
      const usedPending = pending?.code && effectiveCodes.includes(pending.code as ShunAttackCode)
      for (const code of effectiveCodes) {
        const consumePending = pending?.code === code
        const { entry } = await postShunItemMovement(tx, {
          userId: actorId, code, type: 'USED',
          requestKey: codes.length === 1 ? `round:${round.id}` : `round:${round.id}:${code}`,
          day, configVersion: activeItems.version,
        }, { consumePending })
        await tx.shunItemRoundEffect.create({ data: { roundId: round.id, code, entryId: entry.id, amount, compensation: code === 'DOUBLE_AMOUNT' ? subsidy : 0 } })
      }
      if (usedPending && pending) await tx.shunItemPending.delete({ where: { userId: actorId } })
    }
    if (usesExtra) await moveShunExtraAttempts(tx, actorId, day, 0, 1)
    return present(tx, round, 'out')
  })
  if (!result) throw new ShunError('NO_TARGET', '暂时没有可顺取的 EF，今日次数不会扣除。')
  mark('settled')
  console.info('[shun-latency]', { requestId, stages: trace, items: requestedCodes?.length ?? 0 })
  // Best effort, after commit: the take moved cumulative progress for both
  // accounts. A failed refresh never fails a settled transfer.
  if ('outcome' in result) return result
  for (const account of [actorId, victimId]) {
    if (account) void triggerBadgeEvaluation(account, 'SHUN_MASTER_SETTLED').catch(() => false)
  }
  return result
}

/** Copy of the ordinary (no letter) victim notification. */
export const SHUN_PLAIN_NOTIFICATION_TITLE = '你的挂号费被顺走啦！'
export function shunPlainNotificationContent(amount: number) {
  return `一位神秘 EF 顺走了你 ${amount} 挂号费，快去调查是谁！`
}

/**
 * Turns one pending round into a delivered notification.
 *
 * The transfer itself was settled when the round was created, so this only
 * decides *how* the victim learns about it. Three callers share it:
 * - the actor choosing "no letter" (`auto = false`, plain),
 * - the actor sending a letter (`auto = false`, letter),
 * - the server sweep for an abandoned round (`auto = true`, plain).
 *
 * Everything happens under the settings row lock, so the sweeper and a late
 * "send letter" can never both win, a second notification is impossible, and
 * the golden capture window is only ever set from the real delivery time.
 */
export async function shunNotifyRound(roundId: string, letter: AnonymousMessageField, options: {
  actorId?: string; auto?: boolean
} = {}) {
  return shunTransaction(async (tx) => {
    const { config } = await settings(tx)
    const round = await tx.shunMasterRound.findFirst({
      where: { id: roundId, ...(options.actorId ? { actorId: options.actorId } : {}) },
    })
    if (!round) throw new ShunError('NOT_FOUND', '未找到这条记录。', 404)
    // Already delivered: replaying a plain request is a no-op, but a letter can
    // never be appended afterwards (that would be a second notification).
    if (round.notifyStatus === SHUN_NOTIFY_STATUS.letter) {
      return { status: SHUN_NOTIFY_STATUS.letter, roundId: round.id, goldenUntil: round.goldenUntil }
    }
    if (round.notifyStatus !== SHUN_NOTIFY_STATUS.pending) {
      if (letter.provided) throw new ShunError('ALREADY_NOTIFIED', '本次通知已发送，无法再补充匿名留言。')
      return { status: round.notifyStatus, roundId: round.id, goldenUntil: round.goldenUntil }
    }
    if (letter.provided && letter.error) throw new ShunError('LETTER_INVALID', letter.error, 400)
    const now = new Date()
    // The golden capture window starts when the victim is actually told, for all
    // three paths. It is written once and never re-extended by re-notification.
    const goldenUntil = new Date(now.getTime() + config.goldenMinutes * 60000)
    const ambush = (round.candidates as string[]).length === 4 ? ' 十面埋伏已生效，调查时多一位候选人。' : ''
    if (letter.provided && letter.content) {
      await tx.shunMasterAnonymousLetter.create({ data: {
        roundId: round.id, senderId: round.actorId, recipientId: round.victimId, content: letter.content,
      } })
      await notify(tx, round.id, round.victimId, ANONYMOUS_LETTER_NOTIFICATION.title,
        ANONYMOUS_LETTER_NOTIFICATION.content + ambush, 'taken-letter', anonymousLetterNotificationLink(round.id))
    } else {
      await notify(tx, round.id, round.victimId, SHUN_PLAIN_NOTIFICATION_TITLE,
        shunPlainNotificationContent(round.amount) + ambush, 'taken', shunInvestigationLink(round.id))
    }
    const status = letter.provided ? SHUN_NOTIFY_STATUS.letter : SHUN_NOTIFY_STATUS.plain
    await tx.shunMasterRound.update({ where: { id: round.id }, data: {
      notifyStatus: status, notifiedAt: now, goldenUntil, notifyAuto: options.auto === true,
    } })
    return { status, roundId: round.id, goldenUntil }
  })
}

/** Actor-driven choice: `null` means "no letter", a string means "send this letter". */
export function shunSendNotification(actorId: string, roundId: string, anonymousMessage: string | null) {
  return shunNotifyRound(roundId, readAnonymousMessageField(anonymousMessage), { actorId })
}

/** Sweeper entry point: only the expiry path, never a player request. */
export function shunSendDueNotification(roundId: string) {
  return shunNotifyRound(roundId, { provided: false }, { auto: true })
}

export async function shunRecords(userId: string, side: 'out' | 'in', cursor?: string, focus?: string,
  period?: { range: RegistrationFeeHistoryRange; dateKey?: string; now?: Date }) {
  const owner = side === 'out' ? { actorId: userId } : { victimId: userId }
  const now = period?.now ?? new Date()
  const { start, end } = getRegistrationFeeHistoryWindow({ ...period, now })
  const own = { ...owner, ...(start && end ? { createdAt: { gte: start, lt: end } } : {}) }
  const effectsEnabled = shunItemsFeatureEnabled()
  const revengeOwn: Prisma.ShunItemRoundEffectWhereInput = {
    code: 'REVENGE',
    round: side === 'out' ? { victimId: userId } : { actorId: userId },
    ...(own.createdAt ? { createdAt: own.createdAt } : {}),
  }
  const revengePrefix = 'revenge-'
  const findOwnedRecord = async (key?: string) => {
    if (!key) return null
    if (key.startsWith(revengePrefix)) {
      if (!effectsEnabled) return null
      const effect = await prisma.shunItemRoundEffect.findFirst({
        where: { ...revengeOwn, entryId: key.slice(revengePrefix.length) },
        select: { entryId: true, createdAt: true, amount: true, round: { select: { actorId: true, victimId: true } } },
      })
      return effect ? { kind: 'revenge' as const, id: effect.entryId, createdAt: effect.createdAt, effect } : null
    }
    const round = await prisma.shunMasterRound.findFirst({ where: { ...own, id: key } })
    return round ? { kind: 'round' as const, id: round.id, createdAt: round.createdAt, round } : null
  }
  const [anchor, focused] = await Promise.all([findOwnedRecord(cursor), findOwnedRecord(focus)])
  if (cursor && !anchor) throw new ShunError('CURSOR', '记录分页已失效。', 400)
  // Merge two independently bounded streams. At the same timestamp, revenge
  // records precede ordinary rounds, then IDs descend within each stream.
  const roundAfter: Prisma.ShunMasterRoundWhereInput = !anchor ? {} : { OR: [
    { createdAt: { lt: anchor.createdAt } },
    { createdAt: anchor.createdAt, ...(anchor.kind === 'round' ? { id: { lt: anchor.id } } : {}) },
  ] }
  const revengeAfter: Prisma.ShunItemRoundEffectWhereInput = !anchor ? {} : { OR: [
    { createdAt: { lt: anchor.createdAt } },
    ...(anchor.kind === 'revenge' ? [{ createdAt: anchor.createdAt, entryId: { lt: anchor.id } }] : []),
  ] }
  const [rows, effects] = await Promise.all([
    prisma.shunMasterRound.findMany({ where: { ...own, ...roundAfter }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21 }),
    effectsEnabled ? prisma.shunItemRoundEffect.findMany({
      where: { ...revengeOwn, ...revengeAfter }, orderBy: [{ createdAt: 'desc' }, { entryId: 'desc' }], take: 21,
      select: { entryId: true, createdAt: true, amount: true, round: { select: { actorId: true, victimId: true } } },
    }) : [],
  ])
  const merged = [
    ...rows.map((round) => ({ kind: 'round' as const, id: round.id, createdAt: round.createdAt, round })),
    ...effects.map((effect) => ({ kind: 'revenge' as const, id: effect.entryId, createdAt: effect.createdAt, effect })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    || (a.kind !== b.kind ? (a.kind === 'revenge' ? -1 : 1) : a.id === b.id ? 0 : a.id > b.id ? -1 : 1))
  const page = merged.slice(0, 20)
  const result = await readShunRecordPage(userId, side, page, focused)

  const last = page.at(-1)
  return { ...result,
    nextCursor: merged.length > 20 && last ? (last.kind === 'revenge' ? revengePrefix : '') + last.id : null, windowAt: now.toISOString() }
}

export type ShunHistoryEntry =
  | { kind: 'round'; id: string; createdAt: Date; round: Round }
  | { kind: 'revenge'; id: string; createdAt: Date; effect: { amount: number; round: { actorId: string; victimId: string } } }

export async function readShunRecordPage(userId: string, side: 'in' | 'out', page: readonly ShunHistoryEntry[], focused: ShunHistoryEntry | null, availability?: ReadonlyMap<string, boolean>) {
  const pageRows = page.flatMap((record) => record.kind === 'round' ? [record.round] : [])
  const focusedRound = focused?.kind === 'round' ? focused.round : null
  // One extra ownership-scoped query instead of one per row, and only for the
  // recipient side: this drives the "read the letter again" entry.
  const letterRoundIds = side === 'in' && (pageRows.length || focusedRound)
    ? new Set((await prisma.shunMasterAnonymousLetter.findMany({
        where: { recipientId: userId, hiddenAt: null,
          roundId: { in: [...pageRows.map((row) => row.id), ...(focusedRound ? [focusedRound.id] : [])] } },
        select: { roundId: true },
      })).map((row) => row.roundId))
    : new Set<string>()
  // Capturer-side counterpart: `senderId` is always the viewer (on 「我顺了谁」
  // they caught this take, on 「谁顺了我」 they caught the person who took from
  // them), so one ownership-scoped query covers both tabs and can never leak.
  const captureLetterRoundIds = (pageRows.length || focusedRound)
    ? new Set((await prisma.shunMasterCaptureLetter.findMany({
        where: { senderId: userId, hiddenAt: null,
          roundId: { in: [...pageRows.map((row) => row.id), ...(focusedRound ? [focusedRound.id] : [])] } },
        select: { roundId: true },
      })).map((row) => row.roundId))
    : new Set<string>()
  async function renderHistory(record: ShunHistoryEntry) {
    if (record.kind === 'round') {
      const row = await present(prisma, record.round, side, letterRoundIds.has(record.id), captureLetterRoundIds.has(record.id))
      const actionable = availability?.get(record.id)
      return actionable === undefined ? row : { ...row, canCapture: actionable }
    }
    return {
      id: 'revenge-' + record.id, recordKind: 'REVENGE' as const,
      createdAt: record.createdAt, amount: record.effect.amount,
      person: await shunPerson(prisma, side === 'out' ? record.effect.round.actorId : record.effect.round.victimId),
    }
  }
  return { records: await Promise.all(page.map(renderHistory)), focused: focused && await renderHistory(focused) }
}

async function loadShunCaptureSnapshot(tx: Tx, round: Round, submitting: boolean) {
  const unavailable = () => new ShunError('UNAVAILABLE', '可用嫌疑人不足，本次不可抓捕。')
  const raw = round.candidates
  if (!hasShunCaptureSnapshot(raw) || round.actorId === round.victimId || round.capturedAt || round.selectedId) throw unavailable()
  const read = (ids: string[]) => tx.user.findMany({
    where: { id: { in: ids }, ...eligible, OR: [{ id: round.actorId }, transactionAccount] },
    select: { ...shunPersonFields, id: true, lastActiveAt: true },
  })
  const ids = [...new Set([round.actorId, ...raw.filter((id): id is string => typeof id === 'string')])]
  const rows = await read(ids)
  const actor = rows.find((row) => row.id === round.actorId)
  if (!actor) throw unavailable()
  const candidatePositions = prepareShunCaptureSlots(raw, round.actorId, round.victimId, new Set(rows.map(({ id }) => id)))
  if (!candidatePositions) throw unavailable()
  const missing = candidatePositions.filter((id) => id === null).length
  const keepIds = candidatePositions.filter((id): id is string => id !== null)
  // A guess made from a stale/damaged list must never settle against a new list.
  // The authenticated start call performs the repair under the existing global
  // transaction lock, so concurrent devices then receive the exact same list.
  if (submitting && missing > 0) throw new ShunError('MODE_CHANGED', '抓捕名单已变化，请重新查看候选人。')
  const replacements = missing ? await selectDecoys(tx, {
    actorId: round.actorId, victimId: round.victimId, actorHasAvatar: !!actor.avatarUrl,
    actorTier: recencyTier(actor.lastActiveAt), count: missing, keepIds,
  }) : []
  const filled = replacements.length ? await read(replacements) : []
  const candidates = completeShunCaptureSlots(candidatePositions, filled.map(({ id }) => id), round.victimId)
  if (!hasShunCaptureSnapshot(candidates) || !candidates.includes(round.actorId)) throw unavailable()
  const goldenDecoyId = candidates.find((id) => id !== round.actorId && id === round.goldenDecoyId)
    ?? candidates.find((id) => id !== round.actorId) ?? null
  const repaired = candidates.length !== raw.length || candidates.some((id, i) => id !== raw[i]) || goldenDecoyId !== round.goldenDecoyId
  if (repaired && !submitting) {
    const saved = await tx.shunMasterRound.updateMany({
      where: { id: round.id, victimId: round.victimId, result: null, capturedAt: null, selectedId: null },
      data: { candidates, goldenDecoyId },
    })
    if (saved.count !== 1) throw unavailable()
  }
  const people = new Map([...rows, ...filled].map((row) => [row.id, {
    uid: row.uid, nickname: getPublicUserDisplayName(row), avatarUrl: row.avatarUrl,
  }]))
  return { candidates, goldenDecoyId, repaired, people }
}

export function shunCapture(userId: string, id: string, guess?: { mode: number; uid: number }) {
  // Captured for the post-commit badge refresh: both sides gained cumulative
  // progress (the victim recovered, the actor's take becomes a real loss).
  let actorId: string | null = null
  return shunTransaction(async (tx) => {
    const { config } = await settings(tx)
    if (!await tx.user.findFirst({ where: { id: userId, ...eligible }, select: { id: true } })) {
      throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)
    }
    const round = await tx.shunMasterRound.findFirst({ where: { id, victimId: userId } })
    if (!round) throw new ShunError('NOT_FOUND', '未找到这条记录。', 404)
    actorId = round.actorId
    if (round.result) return { record: await present(tx, round, 'in') }
    const now = new Date()
    const accounts = guess ? await lockAccounts(tx, [round.actorId, userId]) : null
    const golden = captureMode(now, round.goldenUntil) === 2
    const { candidates, goldenDecoyId, people, repaired } = await loadShunCaptureSnapshot(tx, round, Boolean(guess))
    const visible = visibleShunCaptureIds(candidates, round.actorId, goldenDecoyId, golden)
    const options = visible.flatMap((candidate) => {
      const person = people.get(candidate)
      return person ? [person] : []
    })
    if (options.length !== visible.length) throw new ShunError('UNAVAILABLE', '候选账号不可展示，本次不可抓捕。')
    if (new Set(options.map((person) => person.uid)).size !== visible.length) throw new Error('SHUN_CAPTURE_IDENTITY_INVARIANT')
    const mode = visible.length
    if (guess && (repaired || guess.mode !== mode || captureMode(new Date(), round.goldenUntil) !== captureMode(now, round.goldenUntil))) {
      throw new ShunError('MODE_CHANGED', '抓捕模式已变化，请重新查看候选人。')
    }
    if (!guess || !accounts) return { mode, golden, candidates: options, goldenUntil: round.goldenUntil, serverNow: now }
    const chosen = options.findIndex((person) => person.uid === guess.uid)
    if (chosen < 0) throw new ShunError('INVALID_CHOICE', '请选择当前候选名单中的 EF。', 400)
    const selectedId = visible[chosen]
    const correct = selectedId === round.actorId
    const actorBalance = accounts.get(round.actorId) ?? 0
    const receiver = accounts.get(userId)
    if (receiver === undefined) throw new ShunError('BALANCE', '目前无法完成挂号费结算。')
    const debit = correct ? Math.min(Math.max(0, actorBalance), round.amount) : 0
    const compensation = correct ? round.amount - debit : 0
    // The full outstanding claim was reserved at the time of transfer.
    await tx.shunMasterSettings.update({ where: { id: 1 }, data: {
      reserved: { decrement: round.amount }, compensated: { increment: compensation },
    } })
    if (correct) {
      await ledger(tx, id, round.actorId, actorBalance, -debit, 'recover', `shun:${id}:take:${round.actorId}`)
      await revokeShunCardSubsidy(tx, round, actorBalance - debit)
      await ledger(tx, id, userId, receiver, debit, 'recover', `shun:${id}:take:${userId}`)
      await ledger(tx, id, userId, receiver + debit, compensation, 'compensate', `shun:${id}:take:${userId}`)
      if (compensation) await tx.userOperationLog.create({ data: {
        userId, category: 'SHUN_MASTER', action: 'COMPENSATION', summary: '触发挂号费补偿', source: 'WEB', operatorType: 'SYSTEM',
        targetType: 'ShunMasterRound', targetId: id, riskLevel: 'MEDIUM', metadata: { compensation, roundId: id },
      } })
    }
    const final = await tx.shunMasterRound.update({ where: { id }, data: { mode, selectedId,
      result: correct ? 'SUCCESS' : 'FAILED', recovered: correct ? round.amount : 0, compensation, capturedAt: now,
      // Only a successful capture opens the deferred notice window: the caught
      // actor is told once the capturer decides about a counter note, or when
      // the 120-second sweep expires. A failed capture has nobody to tell.
      ...(correct ? {
        captureNotifyStatus: SHUN_CAPTURE_NOTIFY_STATUS.pending,
        captureNotifyDueAt: new Date(now.getTime() + SHUN_CAPTURE_NOTIFY_WINDOW_MS),
      } : {}) } })
    // V5 recovery bonus: platform-funded, equal to the amount actually
    // recovered, decided at most once per capture. The guarded update is the
    // idempotency gate — a replay or a concurrent guess can never re-roll or
    // pay twice, and it shares the round row lock already held by settle.
    if (correct) {
      const won = config.bonusChance > 0 && randomInt(100) < config.bonusChance
      const claimed = await tx.shunMasterRound.updateMany({
        where: { id, bonusRolled: false },
        data: { bonusRolled: true, bonusAwarded: won ? round.amount : 0 },
      })
      if (claimed.count === 1 && won) {
        await ledger(tx, id, userId, receiver + debit + compensation, round.amount, 'bonus')
        await tx.userOperationLog.create({ data: {
          userId, category: 'SHUN_MASTER', action: 'RECOVERY_BONUS', summary: '抓捕成功触发额外奖励',
          source: 'WEB', operatorType: 'SYSTEM', targetType: 'ShunMasterRound', targetId: id,
          metadata: { bonus: round.amount, recovered: round.amount, roundId: id, chance: config.bonusChance },
        } })
      }
    }
    // Re-read so the capturer's own result carries the persisted bonus amount
    // instead of the pre-roll snapshot.
    const settled = correct ? await tx.shunMasterRound.findUniqueOrThrow({ where: { id } }) : final
    return { record: await present(tx, settled, 'in') }
  }).then((outcome) => {
    // Best effort, after commit: a failed badge refresh must never fail a
    // settled capture, and every metric is re-derivable from the rounds anyway.
    for (const account of [userId, actorId]) {
      if (account) void triggerBadgeEvaluation(account, 'SHUN_MASTER_SETTLED').catch(() => false)
    }
    return outcome
  })
}

/** Capture-result notification copy for the caught actor. */
function notifyCapture(tx: Tx, round: Round, withLetter: boolean) {
  const title = CAPTURE_RESULT_NOTIFICATION.title
  const content = withLetter
    ? CAPTURE_RESULT_NOTIFICATION.letter(round.amount)
    : CAPTURE_RESULT_NOTIFICATION.plain(round.amount)
  return notify(tx, round.id, round.actorId, title, content,
    withLetter ? 'captured-letter' : 'captured',
    withLetter ? captureLetterLink(round.id) : captureInvestigationLink(round.id))
}

/**
 * Turns one successful capture into a delivered capture-result notice.
 *
 * The recovery (and the optional bonus) were settled when the capture was
 * accepted, so this only decides *how* the caught actor learns about it:
 * - the capturer choosing "no note" (`auto = false`, plain),
 * - the capturer sending a counter note (`auto = false`, letter),
 * - the server sweep when the capturer walked away (`auto = true`, plain).
 *
 * Everything runs under the settings row lock, exactly like the take flow, so
 * the sweep and a late "send note" can never both win and a second notice is
 * impossible. A note can never be appended once the plain notice went out.
 */
export async function shunCaptureNotifyRound(roundId: string, letter: AnonymousMessageField, options: {
  capturerId?: string; auto?: boolean
} = {}) {
  const withLetter = letter.provided && !!letter.content
  const outcome = await shunTransaction(async (tx) => {
    await settings(tx)
    const round = await tx.shunMasterRound.findFirst({
      where: { id: roundId, ...(options.capturerId ? { victimId: options.capturerId } : {}) },
    })
    if (!round) throw new ShunError('NOT_FOUND', '未找到这条记录。', 404)
    // A failed capture never exposes the actor and never accepts a note.
    if (round.result !== 'SUCCESS') throw new ShunError('NOT_CAPTURED', '本次抓捕未成功，无法留言。', 409)
    if (round.captureNotifyStatus === SHUN_CAPTURE_NOTIFY_STATUS.letter) {
      return { status: SHUN_CAPTURE_NOTIFY_STATUS.letter, roundId: round.id }
    }
    if (round.captureNotifyStatus !== SHUN_CAPTURE_NOTIFY_STATUS.pending) {
      if (letter.provided) throw new ShunError('ALREADY_NOTIFIED', '抓捕通知已发送，无法再补充留言。')
      return { status: round.captureNotifyStatus, roundId: round.id }
    }
    if (letter.provided && letter.error) throw new ShunError('LETTER_INVALID', letter.error, 400)
    const now = new Date()
    if (withLetter) {
      // `roundId` is unique, so this can never grow a second note; the status
      // check above already guarantees the plain notice did not win.
      await tx.shunMasterCaptureLetter.create({ data: {
        roundId: round.id, senderId: round.victimId, recipientId: round.actorId, content: letter.content as string,
      } })
    }
    await notifyCapture(tx, round, withLetter)
    const status = withLetter ? SHUN_CAPTURE_NOTIFY_STATUS.letter : SHUN_CAPTURE_NOTIFY_STATUS.plain
    await tx.shunMasterRound.update({ where: { id: round.id }, data: {
      captureNotifyStatus: status, captureNotifiedAt: now, captureNotifyAuto: options.auto === true,
    } })
    return { status, roundId: round.id }
  })
  return outcome
}

/** Capturer-driven choice: `null` means "no note", a string means "send this note". */
export function shunSendCaptureNotification(capturerId: string, roundId: string, message: string | null) {
  return shunCaptureNotifyRound(roundId, readCaptureMessageField(message), { capturerId })
}

/** Sweeper entry point for an abandoned capture result. */
export function shunSendDueCaptureNotification(roundId: string) {
  return shunCaptureNotifyRound(roundId, { provided: false }, { auto: true })
}

export async function updateShunConfig(userId: string, draft: ShunConfig) {
  return shunTransaction(async (tx) => {
    const { state, config: old } = await settings(tx)
    const config = { ...draft, enabled: old.enabled }
    const rulesVersion = state.rulesVersion + Number(shunRulesChanged(old, config))
    await tx.shunMasterSettings.update({ where: { id: 1 }, data: { config, rulesVersion } })
    await tx.userOperationLog.create({ data: { userId, operatorUserId: userId, category: 'SHUN_MASTER',
      action: 'CONFIG_UPDATE', summary: '保存顺大师配置', metadata: { old, config, rulesVersion }, source: 'WEB', operatorType: 'ADMIN' } })
    return { config, rulesVersion }
  })
}

export async function setShunEnabled(userId: string, enabled: boolean) {
  return shunTransaction(async (tx) => {
    const { state, config: old } = await settings(tx)
    const config = { ...old, enabled }
    if (old.enabled !== enabled) {
      await tx.shunMasterSettings.update({ where: { id: 1 }, data: { config } })
      await tx.userOperationLog.create({ data: { userId, operatorUserId: userId, category: 'SHUN_MASTER',
        action: 'CONFIG_UPDATE', summary: enabled ? '正式启用顺大师' : '关闭顺大师',
        metadata: { old, config }, source: 'WEB', operatorType: 'ADMIN' } })
    }
    return { config, rulesVersion: state.rulesVersion, effectiveEnabled: enabled }
  })
}

/**
 * Permanently opts a user out of Shun Master. Idempotent: the guarded update
 * only writes for a still-participating account, so repeated requests never
 * move the timestamp and there is no rejoin surface anywhere in the codebase.
 * Existing rounds, ledger entries, letters, notifications and captures are
 * left untouched; already-settled pending notices continue via the V4 sweep.
 */
export async function shunPermanentOptOut(userId: string) {
  const now = new Date()
  return shunTransaction(async (tx) => {
    const result = await tx.user.updateMany({
      where: { id: userId, permanentlyOptedOutAt: null },
      data: { permanentlyOptedOutAt: now },
    })
    if (result.count === 1) {
      await tx.userOperationLog.create({ data: { userId, category: 'SHUN_MASTER', action: 'PERMANENT_OPT_OUT',
        summary: '永久退出顺大师', source: 'WEB', operatorType: 'USER', metadata: { at: now.toISOString() } } })
    }
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { permanentlyOptedOutAt: true } })
    return { optedOut: user.permanentlyOptedOutAt !== null, permanentlyOptedOutAt: user.permanentlyOptedOutAt }
  })
}

type ShunExtraPool = { extraAttemptsGranted: number; extraAttemptsUsed: number }

function shunExtraRemaining(pool: ShunExtraPool | null) {
  return Math.max(0, (pool?.extraAttemptsGranted ?? 0) - (pool?.extraAttemptsUsed ?? 0))
}

/** One per-user/day ledger for deferred and immediate extra opportunities.
 * Call inside the same serialized transaction as any transfer or inventory write.
 */
async function moveShunExtraAttempts(tx: Tx, userId: string, day: string, granted: 0 | 1, used: 0 | 1) {
  const where = { userId_day: { userId, day } }
  if (!granted) {
    const daily = await tx.shunItemDaily.findUniqueOrThrow({ where })
    if (shunExtraRemaining(daily) < used) throw new ShunError('LIMIT', '今日额外顺取次数已用完。')
    await tx.shunItemDaily.update({ where, data: { extraAttemptsUsed: { increment: used } } })
    return
  }
  await tx.shunItemDaily.upsert({
    where, create: { userId, day, extraAttemptsGranted: granted, extraAttemptsUsed: used },
    update: { extraAttemptsGranted: { increment: granted }, extraAttemptsUsed: { increment: used } },
  })
}

export async function applyShunExtraAttempt(userId: string, requestId: string, clock = () => new Date()) {
  if (!shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  try {
    return await shunTransaction(async (tx) => {
      const { config } = await settings(tx)
      await lockShunItemUsers(tx, [userId])
      const requestKey = `extra-attempt:${requestId}`
      const existing = await tx.shunItemEntry.findUnique({
        where: { userId_type_requestKey: { userId, type: 'USED', requestKey } },
      })
      if (existing) return { applied: true, day: existing.day }
      const active = await tx.shunItemConfigVersion.findFirst({
        orderBy: { version: 'desc' },
        include: { definitions: true },
      })
      if (!config.enabled || !active?.enabled || !active.definitions.some((item) => item.code === 'EXTRA_ATTEMPT' && item.enabled)) {
        throw new ShunError('DISABLED', '顺手牵羊暂不可使用。')
      }
      const account = await tx.user.findFirst({ where: { id: userId, ...transactionAccount }, select: { id: true } })
      if (!account) throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)
      const day = shunDay(clock())
      // Preserve this item's existing daily activation limit. Immediate
      // revenge grants count in the common pool but not against this item limit.
      const activations = await tx.shunItemEntry.count({ where: { userId, day, type: 'USED', code: 'EXTRA_ATTEMPT' } })
      const limit = (validateShunItemDraft(active)?.rules ?? defaultShunItemRules).extraAttempts
      if (activations >= limit) {
        throw new ShunError('LIMIT', '今天已达到顺手牵羊使用上限。')
      }
      await postShunItemMovement(tx, { userId, code: 'EXTRA_ATTEMPT', type: 'USED', requestKey, day, configVersion: active.version })
      await moveShunExtraAttempts(tx, userId, day, 1, 0)
      return { applied: true, day }
    })
  } catch (error) {
    if (error instanceof ShunItemInventoryError && error.code === 'INSUFFICIENT_ITEMS') {
      throw new ShunError('ITEM_STOCK', '顺手牵羊库存不足。', 409)
    }
    throw error
  }
}

export async function shunItemBox(userId: string, includePack = false) {
  if (!shunItemsFeatureEnabled()) return { enabled: false }
  return shunTransaction(async (tx) => {
    await lockShunItemUsers(tx, [userId])
    const active = await tx.shunItemConfigVersion.findFirst({
      orderBy: { version: 'desc' },
      // weight 是配置校验的必填项：漏选会让 validateShunItemDraft 返回 null，
      // 进而把整个百宝箱判成 disabled，因此必须一起取回。
      include: { definitions: { select: { code: true, name: true, description: true, icon: true, rarity: true, enabled: true, weight: true } } },
    })
    if (!active?.enabled) return { enabled: false }
    const draft = validateShunItemDraft(active)
    if (!draft?.enabled) return { enabled: false }
    await currentShunPending(tx, userId, shunDay(new Date()))
    const inventory = await tx.shunItemInventory.findMany({ where: { userId }, select: { code: true, available: true, pending: true } })
    const history = await tx.shunItemEntry.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: { id: true, code: true, type: true, availableDelta: true, pendingDelta: true, createdAt: true },
    })
    const items = active.definitions.filter((item) => isFreeShunItemCode(item.code)).map((definition) => {
      const balance = inventory.find((row) => row.code === definition.code)
      return { ...definition, available: balance?.available ?? 0, pending: balance?.pending ?? 0 }
    })
    const { rules } = draft
    if (includePack && isShunPackRuntimeReady()) {
      const descriptions = {
        GUESS_AFFECTION: '随机向一位符合条件的好友发起猜拳挑战，消耗一次顺取机会。主动发起挑战不占用自身每日被顺次数，被选中的好友仍受每日被顺次数限制。',
        TRUST: '向一位好友发起独吞或平分的信任挑战。',
        SORRY_THANK_YOU: '持有即自动生效。下一次被顺取时，免除全部损失，并反顺对方随机1—7挂号费，每次触发消耗一个道具。',
      }
      for (const code of Object.keys(SHUN_PACK_EXCLUSIVE_ITEMS) as (keyof typeof SHUN_PACK_EXCLUSIVE_ITEMS)[]) {
        const row = inventory.find((item) => item.code === code)
        items.push({ code, ...SHUN_PACK_EXCLUSIVE_ITEMS[code], description: descriptions[code], icon: code,
          enabled: true, weight: 0, available: row?.available ?? 0, pending: 0 })
      }
    }
    // 获取方式说明必须来自服务端当前生效配置，后台调整后前端说明自动一致。
    const giftEnabled = active.definitions.some((item) => item.code === 'FRIEND_GIFT' && item.enabled)
    const giftPool = (Object.keys(SHUN_GIFT_WEIGHTS) as Array<keyof typeof SHUN_GIFT_WEIGHTS>).map((code) => ({
      code,
      name: active.definitions.find((item) => item.code === code)?.name ?? SHUN_ITEM_CATALOG[code].name,
      weight: rules.gifts[code],
    }))
    return {
      enabled: true, items, history,
      total: items.reduce((sum, row) => sum + row.available + row.pending, 0),
      guide: {
        dailyMain: rules.dailyMain,
        weekly: { 3: rules.weekly[3], 5: rules.weekly[5], 7: rules.weekly[7] },
        community: rules.community,
        dailyMax: rules.dailyMax,
        drops: rules.drops,
        giftsReceived: rules.giftsReceived,
        extraAttempts: rules.extraAttempts,
        commentMinChars: rules.commentMinChars,
        giftEnabled,
        giftPool: giftEnabled ? giftPool : [],
      },
    }
  })
}

export type ShunItemHistoryFilter = 'all' | 'acquired' | 'used' | 'gift'

const SHUN_HISTORY_TYPES: Record<Exclude<ShunItemHistoryFilter, 'all'>, string[]> = {
  acquired: ['DAILY_MAIN', 'COMMUNITY_DROP', 'WEEKLY_REWARD', 'GIFT_RECEIVED', 'GIFT_REWARD', 'ADMIN_GRANT'],
  used: ['USED', 'RESERVED', 'RELEASED'],
  gift: ['GIFT_SENT', 'GIFT_RECEIVED', 'GIFT_REWARD'],
}

const SHUN_DROP_SOURCE_LABELS: Record<string, string> = {
  CHECK_IN: '每日挂号', PRESCRIPTION: '领取处方', COMMENT: '有效评论', SHARE: '分享帖子', LIKE: '点赞帖子',
}

/**
 * 历史记录里的来源文案。保底掉落的 requestKey 形如 `day:KIND:GUARANTEE`，
 * 取第二段即可与概率掉落显示同一来源，用户看不出保底。
 */
export function shunItemSourceLabel(type: string, requestKey: string): string | null {
  const parts = requestKey.split(':')
  if (type === 'COMMUNITY_DROP') return parts[1] ? SHUN_DROP_SOURCE_LABELS[parts[1]] ?? null : null
  if (type === 'WEEKLY_REWARD') return parts[1] ? `连续 ${parts[1]} 天` : null
  return null
}

function historyCursor(entry: { id: string; createdAt: Date }) {
  return `${entry.createdAt.getTime()}_${entry.id}`
}

function parseHistoryCursor(cursor?: string): { at: Date; id: string } | null {
  if (!cursor) return null
  const at = cursor.indexOf('_')
  if (at <= 0) return null
  const time = Number(cursor.slice(0, at))
  const id = cursor.slice(at + 1)
  if (!Number.isInteger(time) || time <= 0 || !/^[a-z0-9]{1,40}$/.test(id)) return null
  return { at: new Date(time), id }
}

/**
 * V4.2.1 历史记录：按用户 + 分类倒序分页，并把赠礼两端的实际道具关联出来。
 *
 * 之前的百宝箱只把最近 50 条 ShunItemEntry 平铺出来，既没有赠礼对手/送出道具/
 * 回礼，也无法筛选与翻页，用户关闭弹窗后就看不出这次赠礼到底送给了谁。
 * 记录本身一直是持久化的，缺的是查询与展示。
 */
export async function shunItemHistory(userId: string, filter: ShunItemHistoryFilter = 'all', cursor?: string, limit = 20) {
  if (!shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  const active = await prisma.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, include: { definitions: true } })
  const draft = validateShunItemDraft(active)
  if (!active || !draft?.enabled) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  const take = Math.min(Math.max(Number.isFinite(limit) ? Math.trunc(limit) : 20, 1), 50)
  const before = parseHistoryCursor(cursor)
  const types = filter === 'all' ? null : SHUN_HISTORY_TYPES[filter]
  const rows = await prisma.shunItemEntry.findMany({
    where: {
      userId,
      ...(types ? { type: { in: types as never[] } } : {}),
      ...(before ? { OR: [{ createdAt: { lt: before.at } }, { createdAt: before.at, id: { lt: before.id } }] } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    include: {
      roundEffect: { select: { amount: true, round: { select: {
        id: true, itemEffects: { where: { code: { in: [...SHUN_ATTACK_CODES] } }, select: { code: true } },
      } } } },
    },
  })
  const page = rows.slice(0, take)
  const ids = page.map((row) => row.id)
  const gifts = ids.length ? await prisma.shunItemGift.findMany({
    where: { OR: [{ sentEntryId: { in: ids } }, { receivedEntryId: { in: ids } }, { rewardEntryId: { in: ids } }] },
    include: { sentEntry: true, receivedEntry: true, rewardEntry: true },
  }) : []
  const people = new Map<string, Awaited<ReturnType<typeof shunPerson>>>()
  for (const id of new Set(gifts.flatMap((gift) => [gift.senderId, gift.receiverId]))) {
    people.set(id, await shunPerson(prisma, id))
  }
  // 管理员发放：从 requestKey（grant:taskId:code:unit）取出任务，带出用户可见原因。
  const grantTaskIds = [...new Set(page.filter((row) => row.type === 'ADMIN_GRANT')
    .map((row) => row.requestKey.split(':')[1]).filter(Boolean))]
  const grantTasks = grantTaskIds.length ? await prisma.shunItemGrantTask.findMany({
    where: { id: { in: grantTaskIds } }, select: { id: true, reason: true },
  }) : []
  const grantReasons = new Map(grantTasks.map((task) => [task.id, task.reason]))
  const names = new Map(active.definitions.map((definition) => [definition.code as string, definition.name]))
  const nameOf = (code: string) => names.get(code)
    ?? SHUN_ITEM_CATALOG[code as keyof typeof SHUN_ITEM_CATALOG]?.name
    ?? SHUN_PACK_EXCLUSIVE_ITEMS[code as keyof typeof SHUN_PACK_EXCLUSIVE_ITEMS]?.name ?? '道具'
  const records = page.map((entry) => {
    const gift = gifts.find((row) => row.sentEntryId === entry.id
      || row.receivedEntryId === entry.id || row.rewardEntryId === entry.id)
    const sent = entry.type === 'GIFT_SENT'
    const received = entry.type === 'GIFT_RECEIVED'
    const counterpartId = gift ? (sent || entry.type === 'GIFT_REWARD' ? gift.receiverId : gift.senderId) : null
    // 社区互动展示具体行为来源；旧记录（requestKey 只有日期）没有后缀时退回统称。
    const sourceLabel = shunItemSourceLabel(entry.type, entry.requestKey)
    return {
      id: entry.id,
      type: entry.type,
      code: entry.code,
      name: nameOf(entry.code),
      sourceLabel,
      grantReason: entry.type === 'ADMIN_GRANT' ? grantReasons.get(entry.requestKey.split(':')[1]) ?? null : null,
      amount: entry.availableDelta,
      pendingDelta: entry.pendingDelta,
      settlement: entry.roundEffect ? {
        roundId: entry.roundEffect.round.id,
        amount: entry.roundEffect.amount,
        combination: (SHUN_ATTACK_CODES as readonly string[]).includes(entry.code)
          ? entry.roundEffect.round.itemEffects.map(({ code }) => nameOf(code)) : [],
      } : null,
      createdAt: entry.createdAt.toISOString(),
      gift: gift ? {
        direction: received ? 'received' : 'sent',
        counterpart: counterpartId ? people.get(counterpartId) ?? null : null,
        sentCode: gift.sentEntry.code, sentName: nameOf(gift.sentEntry.code),
        receivedCode: gift.receivedEntry.code, receivedName: nameOf(gift.receivedEntry.code),
        rewardCode: gift.rewardEntry?.code ?? null,
        rewardName: gift.rewardEntry ? nameOf(gift.rewardEntry.code) : null,
        legacy: !gift.rewardEntryId,
      } : null,
    }
  })
  return {
    filter,
    records,
    hasMore: rows.length > take,
    nextCursor: rows.length > take && page.length ? historyCursor(page[page.length - 1]) : null,
  }
}

export async function sendShunItemGift(senderId: string, requestId: string, clock = () => new Date()) {
  if (!shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  const requestKey = `gift:${requestId}`
  const key = { senderId_requestKey: { senderId, requestKey } }
  try {
    const prepared = await shunTransaction(async (tx) => {
      await settings(tx)
      if (await tx.shunItemGiftIntent.findUnique({ where: key })) return null
      const prior = await tx.shunItemEntry.findUnique({
        where: { userId_type_requestKey: { userId: senderId, type: 'GIFT_SENT', requestKey } },
        include: { sentGift: { include: { receivedEntry: { include: { config: { include: { definitions: true } } } } } } },
      })
      if (prior?.sentGift) {
        const { id, receiverId, receivedEntry } = prior.sentGift
        const name = receivedEntry.config.definitions.find(({ code }) => code === receivedEntry.code)?.name
        return { legacy: { id, code: receivedEntry.code, name, rewardCode: null, rewardName: null, receiver: await shunPerson(tx, receiverId) } }
      }

      const active = await tx.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, include: { definitions: true } })
      const draft = validateShunItemDraft(active)
      if (!active || !draft?.enabled || !draft.definitions.some((item) => item.code === 'FRIEND_GIFT' && item.enabled)) {
        throw new ShunError('DISABLED', '天使的礼物暂不可使用。')
      }
      const links = await tx.$queryRaw<Array<{ userAId: string; userBId: string }>>`
        SELECT f.followerId AS userAId, f.followedId AS userBId FROM FriendFollow f
        JOIN FriendFollow r ON r.followerId = f.followedId AND r.followedId = f.followerId
        WHERE f.followerId = ${senderId}`
      const friends = [...new Set(links.map(({ userAId, userBId }) => userAId === senderId ? userBId : userAId))]
        .filter((id) => id !== senderId)
      await lockShunItemUsers(tx, [senderId, ...friends])
      const currentLinks = friends.length ? await tx.$queryRaw<Array<{ id: string }>>`
        SELECT f.followedId AS id FROM FriendFollow f JOIN FriendFollow r
        ON r.followerId = f.followedId AND r.followedId = f.followerId
        WHERE f.followerId = ${senderId} AND f.followedId IN (${Prisma.join(friends)}) FOR UPDATE` : []
      const currentFriendIds = currentLinks.map(row => row.id)
      const sender = await tx.user.findFirst({ where: { ...transactionAccount, id: senderId }, select: { id: true } })
      if (!sender) throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)
      const inventory = await tx.shunItemInventory.findUnique({ where: { userId_code: { userId: senderId, code: 'FRIEND_GIFT' } } })
      if (!inventory?.available) throw new ShunError('ITEM_STOCK', '天使的礼物库存不足。', 409)

      const day = shunDay(clock())
      const rules = draft.rules
      const [eligibleFriends, blocks, full] = await Promise.all([
        tx.user.findMany({ where: { ...transactionAccount, id: { in: currentFriendIds } }, select: { id: true } }),
        tx.block.findMany({
          where: { OR: [{ blockerId: senderId, blockedId: { in: friends } }, { blockedId: senderId, blockerId: { in: friends } }] },
          select: { blockerId: true, blockedId: true },
        }),
        tx.shunItemDaily.findMany({
          where: { day, userId: { in: friends }, giftsReceived: { gte: rules.giftsReceived } },
          select: { userId: true },
        }),
      ])
      const excluded = new Set([...full.map(({ userId }) => userId),
        ...blocks.map(({ blockerId, blockedId }) => blockerId === senderId ? blockedId : blockerId)])
      // A fresh seed per request gives each eligible friend the same chance.
      // Reusing it inside a transaction retry preserves the same random order.
      const matchSeed = randomBytes(32)
      const candidates = eligibleFriends.filter(({ id }) => !excluded.has(id)).map(({ id }) => ({
        id, rank: createHmac('sha256', matchSeed).update(id).digest('hex'),
      })).sort((a, b) => a.rank.localeCompare(b.rank))
      const receiverId = rules.giftsReceived > 0 ? candidates[0]?.id : undefined
      if (!receiverId) throw new ShunError('NO_GIFT_FRIEND', '暂无符合条件的通讯录好友。')

      const pool = (Object.keys(SHUN_GIFT_WEIGHTS) as Array<keyof typeof SHUN_GIFT_WEIGHTS>)
        .map((code) => [code, rules.gifts[code]] as const)
      // V4.2.1：收礼道具与赠送者回礼各自独立抽取，并在正式结算前持久化。
      // 同一 requestKey 重试只会读到这两个已落库的结果，绝不重新抽取。
      const code = drawShunItem(pool)
      const senderCode = drawShunItem(pool)
      await tx.shunItemGiftIntent.create({ data: {
        senderId, requestKey, receiverId, code, senderCode, configVersion: active.version, createdAt: clock(),
      } })
      return null
    })
    if (prepared) return prepared.legacy

    // A settlement rollback leaves this independently committed intent available.
    const settlement = await shunTransaction(async (tx) => {
      await settings(tx)
      const intent = await tx.shunItemGiftIntent.findUniqueOrThrow({ where: key, include: {
        config: { include: { definitions: true } },
      } })
      if (intent.status === 'SETTLED') return { result: intent.result as unknown as {
        id: string; code: typeof intent.code; name: string
        rewardCode: typeof intent.code | null; rewardName: string | null
        receiver: Awaited<ReturnType<typeof shunPerson>>
      } }
      if (intent.status === 'TERMINATED') return null

      const { receiverId, code, configVersion } = intent
      const now = clock()
      const terminate = async () => {
        await tx.shunItemGiftIntent.update({ where: key, data: { status: 'TERMINATED', finishedAt: now } })
        return null
      }
      if (!isFreeShunItemCode(code) || (intent.senderCode !== null && !isFreeShunItemCode(intent.senderCode))) return terminate()
      if (now.getTime() - intent.createdAt.getTime() >= 86_400_000) return terminate()
      const [userAId, userBId] = [senderId, receiverId].sort()
      try {
        await lockShunItemUsers(tx, [senderId, receiverId])
      } catch (error) {
        if (error instanceof ShunItemInventoryError && error.code === 'MISSING_USER') return terminate()
        throw error
      }
      const links = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT f.id FROM FriendFollow f JOIN FriendFollow r
        ON r.followerId = f.followedId AND r.followedId = f.followerId
        WHERE f.followerId = ${userAId} AND f.followedId = ${userBId} FOR UPDATE`
      if (!links.length) return terminate()
      if (await tx.user.count({ where: { ...transactionAccount, id: { in: [senderId, receiverId] } } }) !== 2) return terminate()
      const blocked = await tx.block.findFirst({ where: { OR: [
        { blockerId: senderId, blockedId: receiverId }, { blockerId: receiverId, blockedId: senderId },
      ] } })
      const active = await tx.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, include: { definitions: true } })
      const draft = validateShunItemDraft(active)
      if (blocked || !draft?.enabled || !draft.definitions.some((item) => item.code === 'FRIEND_GIFT' && item.enabled)) return terminate()
      const day = shunDay(now)
      const daily = await tx.shunItemDaily.findUnique({ where: { userId_day: { userId: receiverId, day } } })
      if ((daily?.giftsReceived ?? 0) >= draft.rules.giftsReceived) return terminate()
      const inventory = await tx.shunItemInventory.findUnique({ where: { userId_code: { userId: senderId, code: 'FRIEND_GIFT' } } })
      if (!inventory?.available) return terminate()
      const name = intent.config.definitions.find((item) => item.code === code)?.name ?? SHUN_ITEM_CATALOG[code].name
      const { entry: sent } = await postShunItemMovement(tx, {
        userId: senderId, code: 'FRIEND_GIFT', type: 'GIFT_SENT', requestKey, day, configVersion,
      })
      const { entry: received } = await postShunItemMovement(tx, {
        userId: receiverId, code, type: 'GIFT_RECEIVED', requestKey: sent.id, day, configVersion,
      })
      // V4.2.1 双向赠礼：赠送者回礼与收礼道具在同一个事务内写入，
      // 使用独立的 GIFT_REWARD 获取来源，不占用每日主线/社区行为上限。
      const rewardCode = isFreeShunItemCode(intent.senderCode) ? intent.senderCode : null
      const rewardName = rewardCode
        ? intent.config.definitions.find((item) => item.code === rewardCode)?.name ?? SHUN_ITEM_CATALOG[rewardCode].name
        : null
      const reward = rewardCode
        ? (await postShunItemMovement(tx, {
          userId: senderId, code: rewardCode, type: 'GIFT_REWARD', requestKey, day, configVersion,
        })).entry
        : null
      const gift = await tx.shunItemGift.create({
        data: { senderId, receiverId, sentEntryId: sent.id, receivedEntryId: received.id, rewardEntryId: reward?.id },
      })
      await tx.shunItemDaily.upsert({
        where: { userId_day: { userId: receiverId, day } },
        create: { userId: receiverId, day, giftsReceived: 1 },
        update: { giftsReceived: { increment: 1 } },
      })
      const [senderPerson, receiver] = await Promise.all([shunPerson(tx, senderId), shunPerson(tx, receiverId)])
      await notify(tx, gift.id, receiverId, '天使的礼物',
        `你的好友 ${senderPerson?.nickname ?? 'EF'} 为你送来了一份天使的礼物，你获得了道具『${name}』！`,
        'item-gift', '/shun-master?items=1')
      if (reward && rewardName) {
        await notify(tx, reward.id, senderId, '天使的礼物',
          `你送给 ${receiver?.nickname ?? 'EF'} 的礼物已送达，你也收到了一份回礼道具『${rewardName}』！`,
          'item-gift', '/shun-master?items=1')
      }
      const result = { id: gift.id, code, name, rewardCode: rewardCode ?? null, rewardName, receiver }
      await tx.shunItemGiftIntent.update({ where: key, data: {
        status: 'SETTLED', finishedAt: now, giftId: gift.id, result,
      } })
      return { result }
    })
    if (!settlement) throw new ShunError('NO_GIFT_FRIEND', '本次赠送已结束，未扣除道具。')
    return settlement.result
  } catch (error) {
    if (error instanceof ShunItemInventoryError && error.code === 'INSUFFICIENT_ITEMS') {
      throw new ShunError('ITEM_STOCK', '天使的礼物库存不足。', 409)
    }
    throw error
  }
}
type PendingShunCode = 'DOUBLE_AMOUNT' | 'EXTRA_SUSPECT'

async function releaseShunPending(
  tx: Tx,
  pending: { userId: string; code: import('@prisma/client').ShunItemCode; reservationId: string },
  day: string,
  requestKey: string,
) {
  const reservation = await tx.shunItemEntry.findUniqueOrThrow({ where: { id: pending.reservationId } })
  await postShunItemMovement(tx, {
    userId: pending.userId, code: pending.code, type: 'RELEASED', requestKey, day, configVersion: reservation.configVersion,
  })
  await tx.shunItemPending.delete({ where: { userId: pending.userId } })
}

async function currentShunPending(tx: Tx, userId: string, day: string) {
  const pending = await tx.shunItemPending.findUnique({ where: { userId } })
  if (!pending || pending.day === day) return pending
  await releaseShunPending(tx, pending, day, `expire:${pending.reservationId}`)
  return null
}

export async function setShunItemPending(userId: string, code: PendingShunCode, requestId: string, cancel: boolean) {
  if (!shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  try {
    return await shunTransaction(async (tx) => {
      await lockShunItemUsers(tx, [userId])
      const type = cancel ? 'RELEASED' : 'RESERVED'
      const requestKey = `pending:${requestId}`
      const prior = await tx.shunItemEntry.findUnique({
        where: { userId_type_requestKey: { userId, type, requestKey } },
      })
      if (prior) {
        if (prior.code !== code) throw new ShunError('REQUEST_CONFLICT', '该请求已用于另一件道具。')
        return { applied: true }
      }

      const day = shunDay(new Date())
      const pending = await currentShunPending(tx, userId, day)
      if (cancel) {
        if (!pending || pending.code !== code) throw new ShunError('ITEM_PENDING', '该道具当前没有待生效效果。')
        await releaseShunPending(tx, pending, day, requestKey)
        return { applied: true }
      }

      if (pending) throw new ShunError('ITEM_PENDING', '已有一件道具待生效，请先取消。')
      const active = await tx.shunItemConfigVersion.findFirst({
        orderBy: { version: 'desc' }, include: { definitions: { where: { code, enabled: true } } },
      })
      if (!active?.enabled || !active.definitions.length) throw new ShunError('DISABLED', '该道具暂不可使用。')
      const account = await tx.user.findFirst({ where: { id: userId, ...transactionAccount }, select: { id: true } })
      if (!account) throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)
      const { entry } = await postShunItemMovement(tx, { userId, code, type, requestKey, day, configVersion: active.version })
      await tx.shunItemPending.create({ data: { userId, code, day, reservationId: entry.id } })
      return { applied: true }
    })
  } catch (error) {
    if (error instanceof ShunItemInventoryError && error.code === 'INSUFFICIENT_ITEMS') {
      throw new ShunError('ITEM_STOCK', '道具库存不足。', 409)
    }
    throw error
  }
}

export async function retryShunCapture(userId: string, roundId: string) {
  if (!shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  try {
    return await shunTransaction(async (tx) => {
      await settings(tx)
      const round = await tx.shunMasterRound.findFirst({ where: { id: roundId, victimId: userId } })
      if (!round) throw new ShunError('NOT_FOUND', '未找到这条记录。', 404)
      const prior = await tx.shunItemRoundEffect.findUnique({
        where: { roundId_code: { roundId, code: 'RETRY_CAPTURE' } },
      })
      if (prior) return { recovered: prior.amount }
      if (round.result !== 'FAILED' || round.recovered !== 0) {
        throw new ShunError('INVALID_RESULT', '只有抓捕失败且尚未追回的记录可使用时光倒流。')
      }
      const active = await tx.shunItemConfigVersion.findFirst({
        orderBy: { version: 'desc' },
        include: { definitions: { where: { code: 'RETRY_CAPTURE', enabled: true } } },
      })
      if (!active?.enabled || !active.definitions.length) throw new ShunError('DISABLED', '时光倒流暂不可使用。')
      const accounts = await lockAccounts(tx, [round.actorId, userId])
      const actorBalance = accounts.get(round.actorId)
      const receiver = accounts.get(userId)
      if (actorBalance === undefined || receiver === undefined) throw new ShunError('BALANCE', '目前无法完成挂号费结算。')
      const account = await tx.user.findFirst({ where: { id: userId, ...eligible }, select: { id: true } })
      if (!account) throw new ShunError('ACCOUNT', '当前账号无法参与顺大师。', 403)

      const day = shunDay(new Date())
      const { entry } = await postShunItemMovement(tx, {
        userId, code: 'RETRY_CAPTURE', type: 'USED', requestKey: `retry:${roundId}`, day, configVersion: active.version,
      })
      const debit = Math.min(Math.max(0, actorBalance), round.amount)
      const compensation = round.amount - debit
      const recoveryId = `${roundId}:retry`
      await ledger(tx, recoveryId, round.actorId, actorBalance, -debit, 'recover', `shun:${roundId}:take:${round.actorId}`)
      await revokeShunCardSubsidy(tx, round, actorBalance - debit)
      await ledger(tx, recoveryId, userId, receiver, debit, 'recover', `shun:${roundId}:take:${userId}`)
      await ledger(tx, recoveryId, userId, receiver + debit, compensation, 'compensate', `shun:${roundId}:take:${userId}`)
      // The failed capture already released the original reserve.
      await tx.shunMasterSettings.update({ where: { id: 1 }, data: { compensated: { increment: compensation } } })
      await tx.shunItemRoundEffect.create({
        data: { roundId, code: 'RETRY_CAPTURE', entryId: entry.id, amount: round.amount, compensation },
      })
      if (compensation) await tx.userOperationLog.create({ data: {
        userId, category: 'SHUN_MASTER', action: 'COMPENSATION', summary: '时光倒流触发挂号费补偿',
        source: 'WEB', operatorType: 'SYSTEM', targetType: 'ShunMasterRound', targetId: roundId, riskLevel: 'MEDIUM',
        metadata: { compensation, roundId, item: 'RETRY_CAPTURE' },
      } })
      await notify(tx, roundId, userId, '时光倒流', `你成功追回了 ${round.amount} 挂号费！`, 'retry-capture')
      await notify(tx, roundId, round.actorId, '时光倒流', `此前顺取的 ${round.amount} 挂号费已被追回。`,
        'retry-capture-actor', `/shun-master?record=${roundId}&side=out`)
      return { recovered: round.amount }
    })
  } catch (error) {
    if (error instanceof ShunItemInventoryError && error.code === 'INSUFFICIENT_ITEMS') {
      throw new ShunError('ITEM_STOCK', '时光倒流库存不足。', 409)
    }
    throw error
  }
}

function revengeReceivedWhere(day: string, actorId?: string): Prisma.ShunItemRoundEffectWhereInput {
  return { code: 'REVENGE', entry: { day }, ...(actorId ? { round: { actorId } } : {}) }
}

export async function settleShunRevenge(userId: string, roundId: string, clock = () => new Date()) {
  if (!shunItemsFeatureEnabled()) throw new ShunError('DISABLED', '顺大师道具暂未开放。', 404)
  const roll = randomInt(100)
  const rolled = roll < 40 ? 1 : roll < 75 ? 2 : 3
  try {
    return await shunTransaction(async (tx) => {
      const { config } = await settings(tx)
      const round = await tx.shunMasterRound.findFirst({ where: { id: roundId, victimId: userId } })
      if (!round) throw new ShunError('NOT_FOUND', '未找到这条记录。', 404)
      const effects = await tx.shunItemRoundEffect.findMany({
        where: { roundId, code: { in: ['REVENGE', 'RETRY_CAPTURE'] } },
      })
      const prior = effects.find(({ code }) => code === 'REVENGE')
      if (prior) return { amount: prior.amount }
      if (round.result !== 'SUCCESS' && !effects.some(({ code }) => code === 'RETRY_CAPTURE')) {
        throw new ShunError('INVALID_RESULT', '抓捕成功后才可以使用最佳损友。')
      }
      const active = await tx.shunItemConfigVersion.findFirst({
        orderBy: { version: 'desc' }, include: { definitions: { where: { code: 'REVENGE', enabled: true } } },
      })
      if (!config.enabled || !active?.enabled || !active.definitions.length) {
        throw new ShunError('DISABLED', '最佳损友暂不可使用。')
      }
      const accounts = await lockAccounts(tx, [round.actorId, userId])
      const target = accounts.get(round.actorId)
      const receiver = accounts.get(userId)
      if (!target || target < 0 || receiver === undefined) throw new ShunError('REVENGE_UNAVAILABLE', '暂不可反击。')
      const eligibility = await tx.user.count({ where: { ...transactionAccount, id: { in: [round.actorId, userId] } } })
      if (eligibility !== 2) throw new ShunError('REVENGE_UNAVAILABLE', '暂不可反击。')
      const day = shunDay(clock())
      const pending = await currentShunPending(tx, userId, day)
      if (pending) throw new ShunError('ITEM_PENDING', '请先取消待生效道具。')
      const [legacyTakes, revenges, combined] = await Promise.all([
        tx.shunMasterRound.count({ where: { day, victimId: round.actorId } }),
        tx.shunItemRoundEffect.count({ where: revengeReceivedWhere(day, round.actorId) }),
        shunReceiveQuota(tx, day, [round.actorId]),
      ])
      if (legacyTakes + revenges >= config.victimCap || shunReceiveQuotaUsed(combined, round.actorId) >= SHUN_DAILY_RECEIVE_LIMIT) {
        throw new ShunError('REVENGE_UNAVAILABLE', '这位玩家已达到每日被顺上限，暂不可反击。')
      }

      const amount = Math.min(rolled, target)
      const { entry } = await postShunItemMovement(tx, {
        userId, code: 'REVENGE', type: 'USED', requestKey: `revenge:${roundId}`, day, configVersion: active.version,
      })
      await ledger(tx, `${roundId}:revenge`, userId, receiver, amount, 'take')
      await ledger(tx, `${roundId}:revenge`, round.actorId, target, -amount, 'take')
      // Revenge grants and spends its extra chance in this one transaction;
      // it never mints a second, reusable chance for an already settled transfer.
      await moveShunExtraAttempts(tx, userId, day, 1, 1)
      await tx.shunItemRoundEffect.create({ data: { roundId, code: 'REVENGE', entryId: entry.id, amount } })
      const person = await shunPerson(tx, userId)
      await notify(tx, roundId, round.actorId, '最佳损友', `「${person?.nickname ?? 'EF'}」反击，顺走了 ${amount} 挂号费。`,
        'item-revenge', `/shun-master?record=revenge-${entry.id}&side=in`)
      return { amount }
    })
  } catch (error) {
    if (error instanceof ShunItemInventoryError && error.code === 'INSUFFICIENT_ITEMS') {
      throw new ShunError('ITEM_STOCK', '最佳损友库存不足。', 409)
    }
    throw error
  }
}

export async function recentShunItemDrop(userId: string) {
  if (!shunItemsFeatureEnabled()) return { drop: null }
  const active = await prisma.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, select: { enabled: true } })
  if (!active?.enabled) return { drop: null }
  const entry = await prisma.shunItemEntry.findFirst({
    where: { userId, type: 'COMMUNITY_DROP', createdAt: { gte: new Date(Date.now() - 120_000) } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, code: true, config: { select: { definitions: { select: { code: true, name: true } } } } },
  })
  return { drop: entry && isFreeShunItemCode(entry.code) ? {
    id: entry.id, name: entry.config.definitions.find((item) => item.code === entry.code)?.name ?? SHUN_ITEM_CATALOG[entry.code].name,
  } : null }
}

export async function shunTargetFriends(actorId: string, options: { q?: string; cursor?: string; limit?: number; challenge?: ChallengeKind } = {}) {
  const empty = { eligibleIds: [] as string[], friends: [] as Array<{
    id: string; uid: number; nickname: string; displayName: string; remark: string | null; avatarUrl: string | null
  }>, total: 0, nextCursor: null as string | null }
  if (!shunItemsFeatureEnabled()) return empty
  if (options.challenge && (!isShunPackRuntimeReady() || process.env.SHUN_EXCLUSIVE_ENTRY_PAUSED === 'true')) return empty
  const day = shunDay(new Date())
  const [friends, actor, previous, blocks, challengeTargets, defendedTargets] = await Promise.all([
    loadFriendIds(actorId),
    prisma.user.findFirst({
      where: { ...transactionAccount, id: actorId },
      select: { email: true, emailVerifiedAt: true, phone: true, phoneVerifiedAt: true },
    }),
    prisma.shunMasterRound.findMany({ where: { actorId, day }, select: { victimId: true } }),
    prisma.block.findMany({
      where: { OR: [{ blockerId: actorId }, { blockedId: actorId }] },
      select: { blockerId: true, blockedId: true },
    }),
    options.challenge && exclusiveShunReady() ? prisma.shunExclusiveChallenge.findMany({
      where: { actorId, day, kind: options.challenge, attemptRefunded: false }, select: { targetId: true },
    }) : [],
    exclusiveShunReady() ? prisma.shunDefenseReceipt.findMany({ where: { actorId, day }, select: { targetId: true } }) : [],
  ])
  if (!actor || !friends.size) return empty
  const excluded = new Set([actorId, ...(options.challenge ? challengeTargets.map(row => row.targetId)
    : [...previous.map(row => row.victimId), ...defendedTargets.map(row => row.targetId)]),
    ...blocks.map(({ blockerId, blockedId }) => blockerId === actorId ? blockedId : blockerId)])
  const ids = [...friends].filter((id) => !excluded.has(id))
  if (!ids.length) return empty
  const linked: Prisma.UserWhereInput[] = [
    ...(actor.email && actor.emailVerifiedAt ? [{ email: actor.email, emailVerifiedAt: { not: null } }] : []),
    ...(actor.phone && actor.phoneVerifiedAt ? [{ phone: actor.phone, phoneVerifiedAt: { not: null } }] : []),
  ]
  const [eligibleFriends, quotas, remarks, combined] = await Promise.all([
    prisma.user.findMany({
      where: { ...transactionAccount, id: { in: ids }, points: options.challenge ? { gte: challengeHold(options.challenge).target } : { gt: 0 }, NOT: linked },
      select: { id: true, uid: true, nickname: true, avatarUrl: true, Profile: { select: { displayName: true } } },
      orderBy: [{ uid: 'asc' }, { id: 'asc' }],
    }),
    receiveQuotas(prisma, day, ids),
    prisma.friendRemark.findMany({ where: { ownerId: actorId, friendId: { in: ids } }, select: { friendId: true, remark: true } }),
    shunReceiveQuota(prisma, day, ids),
  ])
  // Only the viewer's own aliases are read; nothing from another user's
  // address book can reach this list.
  const remarkMap = new Map(remarks.map((row) => [row.friendId, row.remark]))
  const all = eligibleFriends
    .filter(user => shunReceiveQuotaUsed(combined, user.id) < SHUN_DAILY_RECEIVE_LIMIT
      && (options.challenge || !quotas.targetUsed.has(user.id)))
    .map((user) => ({
      id: user.id, uid: user.uid, nickname: user.nickname,
      displayName: remarkMap.get(user.id) || user.Profile?.displayName || user.nickname,
      remark: remarkMap.get(user.id) ?? null, avatarUrl: user.avatarUrl,
    }))
  const matched = all.filter((friend) => matchesTargetFriend(friend, options.q ?? ''))
  const offsetRaw = options.cursor === undefined ? 0 : Number(options.cursor)
  const offset = Number.isSafeInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0
  const limit = Math.min(50, Math.max(1, Number.isSafeInteger(options.limit) ? options.limit! : 30))
  const page = matched.slice(offset, offset + limit)
  const next = offset + limit < matched.length ? String(offset + limit) : null
  // A UI hint only. shunAttempt repeats every check under locks.
  return { eligibleIds: all.map((friend) => friend.id), friends: page, total: matched.length, nextCursor: next }
}
