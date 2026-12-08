import { prescriptionAmountDrawWhere, prescriptionAmountMetricKey, readPrescriptionAmountBadgeConfig } from '@/lib/badge-prescription-amount'
import { calculateCheckinStreaks, getShanghaiDateKey } from '@/lib/checkin'
import { GUESS_SONG_RISK_THRESHOLD } from '@/lib/guess-song-constants'
import { prisma } from '@/lib/prisma'
import { grantBadge, getSustainedBadgeOwnership } from '@/lib/badge-service'
import { badgeAvailabilityWhere, getBadgeAvailability } from '@/lib/badge-phase2'
import { ACTIVE_RELATION_USER_WHERE, accountAgeDays, getUserBadgeMetric, safeMetric, VALID_POST_WHERE } from '@/lib/badge-metrics'
import { getSeriesCompletionEligibleUserIds, getSeriesCompletionPreview, processBadgeGrantEffects } from '@/lib/badge-phase3'
import { getBatchHistoricalBadgeMetrics, getHistoricalBackfillCapability, getHistoricalQualificationWindow, type HistoricalQualificationWindow } from '@/lib/badge-historical'
import { getActivityParticipationBadgeStats, grantEligibleActivityBadges } from '@/lib/activity-badge-rewards'
import { getBirthdayWhereForZodiac, getCurrentZodiacSign, isBirthdayToday, resolveZodiac, resolveZodiacGrantEligibility, type ZodiacSign } from '@/lib/zodiac'
import { resolveZodiacBadgeGrantEligibility, zodiacGrantKey, type ZodiacGrantHistoryRecord } from '@/lib/birthday-zodiac-grant'
import { currentUserBadgeWhere } from '@/lib/badge-validity'
import { getTodayMonthDay } from '@/lib/today'
import { backfillBadgeOwnershipRule, getBadgeOwnershipRuleStats } from '@/lib/badge-ownership'
import { getBadgeOwnershipRuleConfig } from '@/lib/badge-ownership-config'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { type BadgeRevokeReason } from '@/lib/badge-revocation'
import { reconcileAspirinBadgeRule } from '@/lib/aspirin-badge'
import { isNormalCheckinOnConfiguredDate, normalizeCheckinOnDateRuleConfig } from '@/lib/checkin-specific-date'
import {
  BADGE_EVALUATION_EVENTS,
  BADGE_RULE_REGISTRY,
  BADGE_RULE_TYPES_WITH_SPECIAL,
  generateBadgeAcquisitionDescription,
  getZodiacFromRuleConfig,
  type ParsedBadgeRule,
  type SupportedBadgeRuleType,
  type BadgeRuleOperatorValue,
} from '@/lib/badge-rules'

const BACKFILL_BATCH_MIN = 100
const BACKFILL_BATCH_MAX = 500

export type BadgeEvaluationEvent = typeof BADGE_EVALUATION_EVENTS[number]
export type BadgeEvaluationSource = 'LIVE_CHECKIN' | 'HISTORICAL_RECONCILE' | 'ADMIN_EXPLICIT_BACKFILL' | 'OTHER'

export function canEvaluateCheckinOnDate(input: {
  source: BadgeEvaluationSource
  eventType?: BadgeEvaluationEvent
  eventId?: string | null
}) {
  return input.source === 'LIVE_CHECKIN'
    && input.eventType === 'CHECKIN_CREATED'
    && typeof input.eventId === 'string'
    && input.eventId.startsWith('normal:')
}

function supportsEvent(ruleType: SupportedBadgeRuleType, eventType: BadgeEvaluationEvent) {
  return (BADGE_RULE_REGISTRY[ruleType].events as readonly string[]).includes(eventType)
}

const EVENT_RULE_TYPES = Object.fromEntries(
  BADGE_EVALUATION_EVENTS.map((eventType) => [
    eventType,
    BADGE_RULE_TYPES_WITH_SPECIAL.filter((ruleType) => supportsEvent(ruleType, eventType)),
  ]),
) as unknown as Record<BadgeEvaluationEvent, readonly SupportedBadgeRuleType[]>

export type BadgeEvaluationSummary = {
  userId: string
  evaluated: number
  eligible: number
  granted: number
  alreadyOwned: number
  failed: number
  failures: string[]
  skippedByRevoke?: number
}

export type BadgeBackfillSummary = {
  badgeId: string
  ruleId: string
  ruleType: SupportedBadgeRuleType
  scanned: number
  granted: number
  alreadyOwned: number
  notEligible: number
  failed: number
  failures: string[]
  nextCursor: string | null
  done: boolean
  mode: 'CURRENT' | 'HISTORICAL_WINDOW'
  historicalWindow: { from: string; until: string } | null
  skippedByRevoke?: number
}

function emptySummary(userId: string): BadgeEvaluationSummary {
  return { userId, evaluated: 0, eligible: 0, granted: 0, alreadyOwned: 0, failed: 0, failures: [], skippedByRevoke: 0 }
}

type ZodiacRegrantHistoryRow = ZodiacGrantHistoryRecord & {
  id: string
  userId: string
}

export type ZodiacBadgePreviewCandidate = {
  userId: string
  uid: number
  displayName: string
  birthday: string | null
  zodiac: ZodiacSign | null
  status: 'PENDING' | 'INCIDENT_REGRANT'
  revokeReason: BadgeRevokeReason | null
}

async function loadZodiacRegrantHistory(userIds: readonly string[], badgeId: string) {
  if (!userIds.length) return new Map<string, ZodiacRegrantHistoryRow[]>()
  const rows = await prisma.userBadge.findMany({
    where: { badgeId, userId: { in: [...new Set(userIds)] } },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      userId: true,
      badgeId: true,
      status: true,
      expiresAt: true,
      sourceType: true,
      revokeReason: true,
      UserBadgeSource: { select: { isActive: true, sourceType: true, sourceId: true, expiresAt: true, revokeReason: true } },
    },
  })
  const byUserId = new Map<string, ZodiacRegrantHistoryRow[]>()
  for (const row of rows) {
    const existing = byUserId.get(row.userId) || []
    existing.push(row)
    byUserId.set(row.userId, existing)
  }
  return byUserId
}

function toBirthdayLabel(month: number | null | undefined, day: number | null | undefined) {
  return month != null && day != null ? `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null
}

export function evaluateBadgeMetric(value: number, operator: BadgeRuleOperatorValue, threshold: number) {
  if (operator === 'LTE') return value <= threshold
  if (operator === 'EQ') return value === threshold
  return value >= threshold
}

export { getBadgeMetricLoader, getUserBadgeMetric } from '@/lib/badge-metrics'

function ruleDescription(rule: Pick<ParsedBadgeRule, 'ruleType' | 'threshold' | 'configJson'>) {
  return generateBadgeAcquisitionDescription(rule.ruleType, rule.threshold, rule.configJson)
}

async function loadEnabledRules(ruleTypes?: readonly SupportedBadgeRuleType[], now = new Date()) {
  return prisma.badgeRule.findMany({
    where: {
      isEnabled: true,
      ...(ruleTypes ? { ruleType: { in: [...new Set(ruleTypes)] } } : {}),
      Badge: { isEnabled: true, isActive: true, grantType: 'AUTO', ...badgeAvailabilityWhere(now) },
    },
    select: {
      id: true,
      badgeId: true,
      ruleType: true,
      operator: true,
      threshold: true,
      secondaryThreshold: true,
      configJson: true,
      isEnabled: true,
      sustainedQualification: true,
      inactiveAfterDays: true,
      revokeAfterDays: true,
    },
  })
}

export type BadgeRuleEvaluationUser = {
  id?: string
  birthMonth?: number | null
  birthDay?: number | null
}

export type BadgeRuleEvaluation = {
  ruleType: SupportedBadgeRuleType
  operator?: BadgeRuleOperatorValue | string
  threshold?: number | null
  configJson?: unknown
  secondaryThreshold?: number | null
}

export type BadgeRuleEvaluationMode = 'AUTO' | 'ADMIN_BACKFILL' | 'RETENTION'

export type BadgeBackfillEligibilityMode = 'CURRENT' | 'HISTORICAL_WINDOW'

function isBirthdayRuleType(ruleType: SupportedBadgeRuleType) {
  return ruleType === 'BIRTHDAY_ZODIAC' || ruleType === 'BIRTHDAY_TODAY'
}

/**
 * Keep persistent and periodic rules idempotent without turning a login into
 * a new earning event. Event-driven rules still inherit the event key passed
 * by their caller, so a genuinely new event can earn a badge again later.
 */
function grantKeyForRule(
  rule: { id: string; badgeId: string; ruleType: SupportedBadgeRuleType; threshold: number | null; configJson?: unknown },
  now: Date,
  grantKeyPrefix?: string,
) {
  if (rule.ruleType === 'ACCOUNT_AGE_DAYS') return `account-age:${rule.id}:${rule.threshold ?? 'none'}`
  if (rule.ruleType === 'BIRTHDAY_TODAY') return `birthday:${getShanghaiDateKey(now)}`
  // Zodiac ownership is persistent qualification based on the user's
  // birthday, so the key must not rotate with the current zodiac period.
  if (rule.ruleType === 'BIRTHDAY_ZODIAC') {
    const targetZodiac = getZodiacFromRuleConfig(rule.configJson)
    return targetZodiac ? zodiacGrantKey({ badgeId: rule.badgeId, ruleId: rule.id, targetZodiac }) : `zodiac:${rule.badgeId}:${rule.id}:UNKNOWN`
  }
  // A specific-date check-in is a one-time achievement. Keep one stable
  // source key for the rule so a later configured date or a retried event
  // cannot create a second ownership/source/notification.
  if (rule.ruleType === 'CHECKIN_ON_DATE') return `checkin-on-date:${rule.id}`
  if (rule.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT') return `prescription-amount:${rule.id}`
  return grantKeyPrefix ? `${grantKeyPrefix}:rule:${rule.id}` : undefined
}

function backfillGrantKey(input: {
  badgeId: string
  ruleId: string
  userId: string
  mode: BadgeBackfillSummary['mode']
  historicalWindow: HistoricalQualificationWindow | null
  scope?: string
}) {
  const windowKey = input.historicalWindow
    ? `${input.historicalWindow.from.toISOString()}:${input.historicalWindow.until.toISOString()}`
    : 'current'
  return `backfill:${input.badgeId}:${input.ruleId}:${input.userId}:${input.scope || 'default'}:${input.mode}:${windowKey}`
}

/**
 * Pure rule predicate shared by event evaluation, daily scans and admin
 * backfill/preview. Non-numeric rules must not be represented by a made-up
 * threshold; birthday rules are evaluated from their typed month/day facts.
 *
 * BIRTHDAY_ZODIAC grant eligibility requires both the user's current stored
 * birthday and the current Shanghai zodiac period. Retention deliberately
 * passes RETENTION so an already legitimate permanent ownership is not
 * revoked when the calendar moves to another sign.
 */
export function evaluateBadgeRule({
  user,
  rule,
  metric = 0,
  now = new Date(),
  mode = 'AUTO',
}: {
  user: BadgeRuleEvaluationUser
  rule: BadgeRuleEvaluation
  metric?: number
  now?: Date
  mode?: BadgeRuleEvaluationMode
}) {
  if (rule.ruleType === 'BIRTHDAY_ZODIAC') {
    const configuredZodiac = getZodiacFromRuleConfig(rule.configJson)
    const eligibility = resolveZodiacGrantEligibility({
      birthMonth: user.birthMonth,
      birthDay: user.birthDay,
      targetZodiac: configuredZodiac,
      now,
      timezone: 'Asia/Shanghai',
    })
    return mode === 'RETENTION' ? eligibility.birthdayMatches : eligibility.eligible
  }

  if (rule.ruleType === 'BIRTHDAY_TODAY') {
    if (user.birthMonth == null || user.birthDay == null) return false
    return isBirthdayToday({ month: user.birthMonth, day: user.birthDay }, now)
  }

  if (rule.ruleType === 'CLINIC_CONSULTATION_STREAK') {
    return evaluateBadgeMetric(metric, 'GTE', rule.threshold || 1)
  }

  if (rule.ruleType === 'CHECKIN_ON_DATE') return metric > 0

  const target = rule.ruleType === 'CONCERT_SHOW_ATTENDED' || rule.ruleType === 'CONCERT_TOUR_ATTENDED'
    ? 1
    : rule.threshold
  if (target === null || target === undefined) return false
  return evaluateBadgeMetric(metric, (rule.operator || 'GTE') as BadgeRuleOperatorValue, target)
}

/**
 * The preview and execution paths must not make different rule decisions.
 * Database metric loading and ownership mutation intentionally stay outside
 * this pure resolver; both paths feed it the same metric and rule snapshot.
 */
export function resolveBadgeBackfillEligibility({
  user,
  rule,
  metric,
  now,
  mode,
}: {
  user: BadgeRuleEvaluationUser
  rule: BadgeRuleEvaluation
  metric: number
  now: Date
  mode: BadgeBackfillEligibilityMode
}) {
  return evaluateBadgeRule({
    user,
    rule,
    metric,
    now,
    mode: mode === 'HISTORICAL_WINDOW' ? 'ADMIN_BACKFILL' : 'AUTO',
  })
}

type BadgeBackfillContext = {
  availability: ReturnType<typeof getBadgeAvailability>
  mode: BadgeBackfillSummary['mode']
  historicalWindow: HistoricalQualificationWindow | null
  historicalCapability: ReturnType<typeof getHistoricalBackfillCapability>
  isLimited: boolean
}

function resolveBadgeBackfillContext(
  badge: { availableFrom: Date | null; availableUntil: Date | null },
  ruleType: SupportedBadgeRuleType,
  now: Date,
): BadgeBackfillContext {
  const availability = getBadgeAvailability(badge, now)
  const historicalCapability = getHistoricalBackfillCapability(ruleType)
  const isLimited = Boolean(badge.availableFrom || badge.availableUntil)
  const mode: BadgeBackfillSummary['mode'] = isLimited ? 'HISTORICAL_WINDOW' : 'CURRENT'
  const historicalWindow = isLimited
    ? getHistoricalQualificationWindow({ availableFrom: badge.availableFrom, availableUntil: badge.availableUntil }, now)
    : null
  return { availability, mode, historicalWindow, historicalCapability, isLimited }
}

function assertBadgeBackfillConfiguration(
  badge: { isEnabled: boolean; isActive: boolean; grantType: string; ruleEnabled: boolean },
  context: BadgeBackfillContext,
) {
  if (badge.grantType !== 'AUTO' || !badge.ruleEnabled) throw new Error('勋章或自动规则当前未启用')
  if (context.availability === 'UPCOMING') throw new Error('限定勋章尚未开始，不能进行历史扫描')
  if (context.isLimited && !context.historicalCapability.supported) {
    throw new Error(`该规则无法可靠判断限定期历史资格：${context.historicalCapability.basis}`)
  }
  // An ended/archived limited badge may still be backfilled from its bounded
  // historical window. Permanent or upcoming disabled badges never enter this
  // path, so current automatic granting remains protected by the normal gate.
  const historicalBackfill = context.mode === 'HISTORICAL_WINDOW' && Boolean(context.historicalWindow)
  if (!badge.isEnabled || !badge.isActive) {
    if (!historicalBackfill) throw new Error('勋章或自动规则当前未启用')
  }
}

export async function evaluateUserAutoBadges(userId: string, ruleTypes?: readonly SupportedBadgeRuleType[], now = new Date(), grantKeyPrefix?: string, eventId?: string | null, evaluationSource: BadgeEvaluationSource = 'OTHER', evaluationEventType?: BadgeEvaluationEvent) {
  const summary = emptySummary(userId)
  const rules = await loadEnabledRules(ruleTypes, now)
  const metrics = new Map<string, number>()
  const newlyGranted: Array<{ badgeId: string; recordId: string; ruleType: SupportedBadgeRuleType }> = []
  const needsBirthdayUser = rules.some((rule) => isBirthdayRuleType(rule.ruleType as SupportedBadgeRuleType))
  const birthdayUser = needsBirthdayUser
    ? await prisma.user.findUnique({ where: { id: userId }, select: { id: true, birthMonth: true, birthDay: true } })
    : null
  if (birthdayUser && birthdayUser.birthMonth != null && birthdayUser.birthDay != null
    && !resolveZodiac(birthdayUser.birthMonth, birthdayUser.birthDay)) {
    console.warn('[badge-rule.birthday.invalid-birthday]', { userId })
  }
  const needsConcertTargets = rules.some((rule) => rule.ruleType === 'CONCERT_SHOW_ATTENDED' || rule.ruleType === 'CONCERT_TOUR_ATTENDED')
  const concertFacts = needsConcertTargets
    ? await prisma.userMusicConcert.findMany({ where: { userId }, select: { concertId: true, MusicConcert: { select: { tourId: true } } } })
    : []

  for (const rule of rules) {
    const type = rule.ruleType as SupportedBadgeRuleType
    // Activity participation has an activity-scoped predicate and is handled
    // by the shared activity scanner, never by the scalar event evaluator.
    if (type === 'BADGE_SERIES_COMPLETE' || type === 'ACTIVITY_PARTICIPATION' || type === 'BADGE_OWNERSHIP') continue
    if (type === 'CLINIC_CONSULTATION_STREAK') {
      summary.evaluated += 1
      try {
        const result = await reconcileAspirinBadgeRule({
          userId,
          rule: {
            id: rule.id,
            badgeId: rule.badgeId,
            ruleType: type,
            threshold: rule.threshold,
            secondaryThreshold: rule.secondaryThreshold,
            configJson: rule.configJson,
            isEnabled: rule.isEnabled,
            sustainedQualification: rule.sustainedQualification,
            inactiveAfterDays: rule.inactiveAfterDays,
            revokeAfterDays: rule.revokeAfterDays,
          },
          now,
        })
        if (result.qualifiedToday) summary.eligible += 1
        if (result.granted) {
          summary.granted += 1
          newlyGranted.push({ badgeId: rule.badgeId, recordId: result.recordId!, ruleType: type })
        } else if (result.restored || result.state === 'ACTIVE') summary.alreadyOwned += 1
      } catch (error) {
        summary.failed += 1
        summary.failures.push(`${rule.id}:${error instanceof Error ? error.message : '阿士匹灵规则计算失败'}`)
      }
      continue
    }
    if (type === 'CHECKIN_ON_DATE') {
      summary.evaluated += 1
      try {
        // This is event-only: a durable row replayed by generic historical
        // reconciliation must never be mistaken for a newly completed check-in.
        if (!canEvaluateCheckinOnDate({ source: evaluationSource, eventType: evaluationEventType, eventId })) continue
        const checkinId = typeof eventId === 'string' && eventId.startsWith('normal:') ? eventId.slice('normal:'.length) : ''
        const config = normalizeCheckinOnDateRuleConfig(rule.configJson)
        const checkin = checkinId && config
          ? await prisma.checkIn.findFirst({
              where: { id: checkinId, userId, type: 'NORMAL', isMakeUp: false },
              select: { userId: true, checkinDateKey: true, type: true, isMakeUp: true },
            })
          : null
        const eligible = Boolean(checkin && config && isNormalCheckinOnConfiguredDate({
          currentUserId: userId,
          checkinUserId: checkin.userId,
          checkinDateKey: checkin.checkinDateKey,
          checkinType: checkin.type,
          isMakeUp: checkin.isMakeUp,
          configuredDates: config.dates,
        }))
        if (!eligible) continue
        summary.eligible += 1
        const result = await grantBadge({
          userId,
          badgeId: rule.badgeId,
          sourceType: 'AUTO_RULE',
          sourceId: rule.id,
          grantKey: grantKeyForRule(rule, now, grantKeyPrefix),
          grantReason: `自动达成：${ruleDescription({ ruleType: type, threshold: rule.threshold, configJson: rule.configJson })}`,
          deferPhase3Effects: true,
        })
        if (result.created) {
          summary.granted += 1
          newlyGranted.push({ badgeId: result.badgeId, recordId: result.recordId, ruleType: type })
        } else if (result.skipped) summary.skippedByRevoke = (summary.skippedByRevoke || 0) + 1
        else summary.alreadyOwned += 1
      } catch (error) {
        summary.failed += 1
        summary.failures.push(`${rule.id}:${error instanceof Error ? error.message : '指定日期挂号规则计算失败'}`)
      }
      continue
    }
    const config = rule.configJson && typeof rule.configJson === 'object' && !Array.isArray(rule.configJson) ? rule.configJson as { concertId?: unknown; tourId?: unknown } : null
    const isTargetRule = type === 'CONCERT_SHOW_ATTENDED' || type === 'CONCERT_TOUR_ATTENDED'
    const metricKey = isTargetRule ? `${type}:${String(config?.concertId || config?.tourId || '')}` : type === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' ? prescriptionAmountMetricKey(rule.configJson) : type
    if (!isBirthdayRuleType(type) && !isTargetRule && rule.threshold === null) continue
    if (!isBirthdayRuleType(type)) {
      if (!metrics.has(metricKey)) {
        const targetMetric = type === 'CONCERT_SHOW_ATTENDED'
          ? concertFacts.some((fact) => fact.concertId === config?.concertId) ? 1 : 0
          : type === 'CONCERT_TOUR_ATTENDED'
            ? concertFacts.some((fact) => fact.MusicConcert.tourId === config?.tourId) ? 1 : 0
            : await getUserBadgeMetric(userId, type, rule.configJson)
        metrics.set(metricKey, targetMetric)
      }
    }
    summary.evaluated += 1
    const eligible = evaluateBadgeRule({
      user: birthdayUser || { id: userId },
      rule: { ruleType: type, operator: rule.operator as BadgeRuleOperatorValue, threshold: rule.threshold, configJson: rule.configJson },
      metric: metrics.get(metricKey) || 0,
      now,
    })
    if (!eligible) continue
    summary.eligible += 1
    try {
      if (type === 'BIRTHDAY_ZODIAC') {
        const history = await loadZodiacRegrantHistory([userId], rule.badgeId)
        const decision = resolveZodiacBadgeGrantEligibility({
          badgeId: rule.badgeId,
          birthMonth: birthdayUser?.birthMonth,
          birthDay: birthdayUser?.birthDay,
          targetZodiac: getZodiacFromRuleConfig(rule.configJson),
          history: history.get(userId) || [],
          now,
        })
        if (decision.hasBlockedTargetHistory) {
          summary.skippedByRevoke = (summary.skippedByRevoke || 0) + 1
          continue
        }
      }
      const result = await grantBadge({
        userId,
        badgeId: rule.badgeId,
        sourceType: 'AUTO_RULE',
        sourceId: rule.id,
        grantKey: grantKeyForRule(rule, now, grantKeyPrefix),
        ...(rule.sustainedQualification ? { initialQualificationAt: now } : {}),
        grantReason: `自动达成：${ruleDescription({ ruleType: type, threshold: rule.threshold, configJson: rule.configJson })}`,
        deferPhase3Effects: true,
      })
      if (result.created) {
        summary.granted += 1
        newlyGranted.push({ badgeId: result.badgeId, recordId: result.recordId, ruleType: type })
      }
      else if (result.skipped) summary.skippedByRevoke = (summary.skippedByRevoke || 0) + 1
      else summary.alreadyOwned += 1
    } catch (error) {
      summary.failed += 1
      summary.failures.push(`${rule.id}:${error instanceof Error ? error.message : '发放失败'}`)
    }
  }
  if (newlyGranted.length) {
    const regularGrants = newlyGranted
      .filter((grant) => !isBirthdayRuleType(grant.ruleType))
      .map(({ badgeId, recordId }) => ({ badgeId, recordId }))
    if (regularGrants.length) {
      try {
        await processBadgeGrantEffects({ userId, grants: regularGrants })
      } catch (error) {
        console.error('[badge-rule.phase3-effects]', { userId, error })
      }
    }
    // The two birthday rule types are independent awards. Process each new
    // record separately so a same-day zodiac + birthday grant produces two
    // distinct badge notifications and remains independently idempotent.
    for (const grant of newlyGranted.filter((item) => isBirthdayRuleType(item.ruleType))) {
      await processBadgeGrantEffects({ userId, grants: [{ badgeId: grant.badgeId, recordId: grant.recordId }] }).catch((error) => {
        console.error('[badge-rule.birthday.effects]', { userId, badgeId: grant.badgeId, error })
      })
    }
  }
  try {
    const { processTrackedBadgeMilestones } = await import('@/lib/badge-phase5')
    await processTrackedBadgeMilestones(userId, ruleTypes || [...new Set(rules.map((rule) => rule.ruleType as SupportedBadgeRuleType))])
  } catch (error) {
    console.error('[badge-rule.milestones]', { userId, error })
  }
  return summary
}

/**
 * Reconcile every birthday-related automatic source after a real birthday
 * mutation. Both grant and retention read the user again by id, so this never
 * evaluates the pre-update profile object. The legacy birthday-commemorative
 * source is handled by the retention compatibility path and is granted here
 * when the new birthday is today.
 */
export async function reconcileBirthdayRelatedBadges(userId: string, now = new Date()) {
  const ruleTypes: readonly SupportedBadgeRuleType[] = ['BIRTHDAY_ZODIAC', 'BIRTHDAY_TODAY']
  // The birthday mutation commits before this service is called. Read by id
  // here (and again inside each evaluator) so an old profile snapshot can
  // never drive the reconciliation.
  const latestBirthday = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, birthMonth: true, birthDay: true },
  })
  const summary = emptySummary(userId)
  if (!latestBirthday) {
    summary.failed = 1
    summary.failures.push('user:生日同步目标不存在')
    return summary
  }

  // Retention runs first so old ineligible sources are removed before the
  // grant pass can re-activate a previously revoked record for the new
  // birthday/zodiac qualification.
  try {
    const { evaluateBadgeRetentionForUser } = await import('@/lib/badge-retention')
    const retention = await evaluateBadgeRetentionForUser(userId, {
      ruleTypes,
      now,
      reason: '生日变更后不再满足生日或星座规则',
    })
    summary.failed += retention.failed
    summary.failures.push(...retention.failures)
  } catch (error) {
    summary.failed += 1
    summary.failures.push(`retention:${error instanceof Error ? error.message : '生日勋章回收失败'}`)
    console.error('[badge-rule.birthday.retention]', { userId, error })
  }

  try {
    const grantSummary = await evaluateUserAutoBadges(userId, ruleTypes, now, `birthday-reconcile:${now.toISOString()}`)
    summary.evaluated += grantSummary.evaluated
    summary.eligible += grantSummary.eligible
    summary.granted += grantSummary.granted
    summary.alreadyOwned += grantSummary.alreadyOwned
    summary.failed += grantSummary.failed
    summary.failures.push(...grantSummary.failures)
  } catch (error) {
    summary.failed += 1
    summary.failures.push(`grant:${error instanceof Error ? error.message : '生日勋章发放失败'}`)
    console.error('[badge-rule.birthday.grant]', { userId, error })
  }

  try {
    const { ensureBirthdayBadge } = await import('@/lib/birthday')
    await ensureBirthdayBadge(userId, getShanghaiDateKey(now))
  } catch (error) {
    summary.failed += 1
    summary.failures.push(`legacy:${error instanceof Error ? error.message : '生日纪念勋章发放失败'}`)
    console.error('[badge-rule.birthday.legacy]', { userId, error })
  }
  return summary
}

/** Backwards-compatible name for callers and integrations using the original helper. */
export const reconcileBirthdayAndZodiacBadges = reconcileBirthdayRelatedBadges

export type ZodiacBadgeScanSummary = {
  zodiac: ZodiacSign | null
  scanned: number
  evaluated: number
  eligible: number
  granted: number
  alreadyOwned: number
  skippedByRevoke: number
  failed: number
  failures: string[]
}

/**
 * Daily zodiac scan. Resolve one Shanghai zodiac period first, then scan only
 * users and rules for that period. The evaluator repeats the same gate so a
 * future caller cannot accidentally turn this back into a birthday-only scan.
 */
export async function grantCurrentZodiacBadgeRewards(now = new Date()): Promise<ZodiacBadgeScanSummary> {
  const zodiac = getCurrentZodiacSign(now, 'Asia/Shanghai')
  const summary: ZodiacBadgeScanSummary = { zodiac, scanned: 0, evaluated: 0, eligible: 0, granted: 0, alreadyOwned: 0, skippedByRevoke: 0, failed: 0, failures: [] }
  if (!zodiac) return summary

  const rules = (await loadEnabledRules(['BIRTHDAY_ZODIAC'], now))
    .filter((rule) => getZodiacFromRuleConfig(rule.configJson) === zodiac)
  if (!rules.length) return summary

  let cursor: string | undefined
  while (true) {
    const users = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        isDeleted: false,
        ...getBirthdayWhereForZodiac(zodiac),
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: BACKFILL_BATCH_MAX,
      select: { id: true, birthMonth: true, birthDay: true },
    })
    if (!users.length) break
    summary.scanned += users.length
    for (const user of users) {
      const newlyGranted: Array<{ badgeId: string; recordId: string }> = []
      for (const rule of rules) {
        const type = rule.ruleType as SupportedBadgeRuleType
        summary.evaluated += 1
        const eligible = evaluateBadgeRule({
          user,
          rule: { ruleType: type, operator: rule.operator as BadgeRuleOperatorValue, threshold: rule.threshold, configJson: rule.configJson },
          now,
        })
        if (!eligible) continue
        summary.eligible += 1
        try {
          const history = await loadZodiacRegrantHistory([user.id], rule.badgeId)
          const decision = resolveZodiacBadgeGrantEligibility({
            badgeId: rule.badgeId,
            birthMonth: user.birthMonth,
            birthDay: user.birthDay,
            targetZodiac: getZodiacFromRuleConfig(rule.configJson),
            history: history.get(user.id) || [],
            now,
          })
          if (decision.hasBlockedTargetHistory) {
            summary.skippedByRevoke += 1
            continue
          }
          const result = await grantBadge({
            userId: user.id,
            badgeId: rule.badgeId,
            sourceType: 'AUTO_RULE',
            sourceId: rule.id,
            grantKey: grantKeyForRule(rule, now),
            grantReason: `自动达成：${ruleDescription({ ruleType: type, threshold: rule.threshold, configJson: rule.configJson })}`,
            obtainedAt: now,
            availabilityMode: 'CURRENT',
            deferPhase3Effects: true,
          })
          if (result.created) {
            summary.granted += 1
            newlyGranted.push({ badgeId: result.badgeId, recordId: result.recordId })
          } else if (result.skipped) summary.skippedByRevoke += 1
          else summary.alreadyOwned += 1
        } catch (error) {
          summary.failed += 1
          summary.failures.push(`${user.id}:${rule.id}:${error instanceof Error ? error.message : '发放失败'}`)
        }
      }
      for (const grant of newlyGranted) {
        await processBadgeGrantEffects({ userId: user.id, grants: [grant] }).catch((error) => {
          console.error('[badge-rule.zodiac.effects]', { userId: user.id, badgeId: grant.badgeId, error })
        })
      }
    }
    cursor = users.at(-1)?.id
    if (users.length < BACKFILL_BATCH_MAX) break
  }
  return summary
}

export async function evaluateBadgesForEvent(userId: string, eventType: BadgeEvaluationEvent, eventId?: string | null, evaluationSource: BadgeEvaluationSource = 'OTHER') {
  const ruleTypes = EVENT_RULE_TYPES[eventType]
  if (!ruleTypes) {
    console.warn('[badge-rule.event.invalid]', { userId, eventType })
    return emptySummary(userId)
  }
  const eventKey = eventId?.trim() ? `event:${eventType}:${eventId.trim()}` : `event:${eventType}`
  if (eventType === 'USER_BIRTHDAY_UPDATED') return reconcileBirthdayRelatedBadges(userId, new Date())
  const summary = await evaluateUserAutoBadges(userId, ruleTypes, new Date(), eventKey, eventId, evaluationSource, eventType)
  // Retention pass runs strictly after the grant pass so a badge that was just
  // re-earned by this very event is counted as still eligible, never revoked.
  // It only looks at RETAIN_WHILE_ELIGIBLE rules the user actually holds
  // through an automatic source and recomputes the same bounded rule types.
  try {
    const { evaluateBadgeRetentionForUser } = await import('@/lib/badge-retention')
    await evaluateBadgeRetentionForUser(userId, { ruleTypes, reason: '持续资格复核未通过' })
  } catch (error) {
    console.error('[badge-rule.event.retention]', { userId, eventType, error })
  }
  return summary
}

/** Event hooks deliberately do not await this function, so badge rules cannot slow or roll back the primary action. */
export function triggerBadgeEvaluation(userId: string, eventType: BadgeEvaluationEvent, eventId?: string | null, evaluationSource: BadgeEvaluationSource = 'OTHER'): Promise<boolean> {
  const frameEvent = eventType === 'CHECKIN_CREATED' ? 'CHECKIN'
    : eventType === 'DAILY_PRESCRIPTION_CLAIMED' ? 'PRESCRIPTION'
      : eventType === 'GUESS_SONG_SESSION_FINISHED' || eventType === 'DUEL_FINISHED' || eventType === 'WANT_LISTEN_SESSION_FINISHED' ? 'GAME' : null
  const frameTask = frameEvent
    ? import('@/lib/official-frame-event').then(({ triggerOfficialAvatarFrames }) => triggerOfficialAvatarFrames(userId, frameEvent)).catch(() => undefined)
    : Promise.resolve()
  const task = evaluateBadgesForEvent(userId, eventType, eventId, evaluationSource).then(async (summary) => {
    await frameTask
    if (summary.failed > 0) {
      console.error('[badge-rule.event.partial]', { userId, eventType, failed: summary.failed, failures: summary.failures.slice(0, 10) })
      return false
    }
    return true
  }).catch((error) => {
    console.error('[badge-rule.event]', { userId, eventType, error })
    return false
  })
  // Existing event hooks intentionally do not await this promise. It resolves
  // to false after logging instead of rejecting, so ignored hooks cannot create
  // an unhandled rejection. A durable caller may await it and inspect false.
  void task
  return task
}

export type BadgeMetricUser = { id: string; createdAt: Date }

function createMetricMap(rows: BadgeMetricUser[]) {
  return new Map(rows.map((row) => [row.id, 0]))
}

export async function getBatchBadgeMetrics(users: BadgeMetricUser[], ruleType: SupportedBadgeRuleType, configJson?: unknown) {
  const userIds = users.map((user) => user.id)
  const metrics = createMetricMap(users)
  if (!userIds.length) return metrics

  switch (ruleType) {
    case 'PRESCRIPTION_AMOUNT_DRAW_COUNT': {
      const config = readPrescriptionAmountBadgeConfig(configJson)
      if (!config) return metrics
      const rows = await prisma.entertainmentDailyDraw.groupBy({
        by: ['userId'],
        where: { OR: userIds.map((id) => prescriptionAmountDrawWhere(id, config)) },
        _count: { _all: true },
      })
      rows.forEach((row) => metrics.set(row.userId, row._count._all))
      return metrics
    }
    case 'POST_COUNT':
    case 'FEATURED_POST_COUNT': {
      const rows = await prisma.post.groupBy({
        by: ['authorId'],
        where: { authorId: { in: userIds }, ...VALID_POST_WHERE, ...(ruleType === 'FEATURED_POST_COUNT' ? { isFeatured: true } : {}) },
        _count: { _all: true },
      })
      rows.forEach((row) => metrics.set(row.authorId, row._count._all))
      return metrics
    }
    case 'CHECKIN_TOTAL_DAYS': {
      const rows = await prisma.checkIn.findMany({ where: { userId: { in: userIds } }, select: { userId: true, checkinDateKey: true } })
      const dates = new Map<string, Set<string>>()
      rows.forEach((row) => {
        const userDates = dates.get(row.userId) || new Set<string>()
        userDates.add(row.checkinDateKey)
        dates.set(row.userId, userDates)
      })
      dates.forEach((dateKeys, userId) => metrics.set(userId, dateKeys.size))
      return metrics
    }
    case 'CHECKIN_STREAK': {
      const rows = await prisma.checkIn.findMany({ where: { userId: { in: userIds } }, select: { userId: true, checkinDateKey: true } })
      const dates = new Map<string, string[]>()
      rows.forEach((row) => {
        const userDates = dates.get(row.userId)
        if (userDates) userDates.push(row.checkinDateKey)
        else dates.set(row.userId, [row.checkinDateKey])
      })
      users.forEach((user) => metrics.set(user.id, calculateCheckinStreaks(dates.get(user.id) || []).currentStreak))
      return metrics
    }
    case 'CHECKIN_ON_DATE': {
      const config = normalizeCheckinOnDateRuleConfig(configJson)
      if (!config) return metrics
      const rows = await prisma.checkIn.findMany({
        where: { userId: { in: userIds }, type: 'NORMAL', isMakeUp: false, checkinDateKey: { in: config.dates } },
        select: { userId: true },
      })
      rows.forEach((row) => metrics.set(row.userId, 1))
      return metrics
    }
    case 'ACCOUNT_AGE_DAYS':
      users.forEach((user) => metrics.set(user.id, accountAgeDays(user.createdAt)))
      return metrics
    case 'FRIEND_COUNT': {
      const [left, right] = await Promise.all([
        prisma.friendship.groupBy({
          by: ['userAId'],
          where: {
            userAId: { in: userIds },
            User_Friendship_userAIdToUser: ACTIVE_RELATION_USER_WHERE,
            User_Friendship_userBIdToUser: ACTIVE_RELATION_USER_WHERE,
          },
          _count: { _all: true },
        }),
        prisma.friendship.groupBy({
          by: ['userBId'],
          where: {
            userBId: { in: userIds },
            User_Friendship_userAIdToUser: ACTIVE_RELATION_USER_WHERE,
            User_Friendship_userBIdToUser: ACTIVE_RELATION_USER_WHERE,
          },
          _count: { _all: true },
        }),
      ])
      left.forEach((row) => metrics.set(row.userAId, (metrics.get(row.userAId) || 0) + row._count._all))
      right.forEach((row) => metrics.set(row.userBId, (metrics.get(row.userBId) || 0) + row._count._all))
      return metrics
    }
    case 'FOLLOWER_COUNT': {
      const rows = await prisma.follow.groupBy({
        by: ['followingId'],
        where: {
          followingId: { in: userIds },
          User_Follow_followerIdToUser: ACTIVE_RELATION_USER_WHERE,
          User_Follow_followingIdToUser: ACTIVE_RELATION_USER_WHERE,
        },
        _count: { _all: true },
      })
      rows.forEach((row) => metrics.set(row.followingId, row._count._all))
      return metrics
    }
    case 'GUESS_SONG_MAX_STREAK': {
      const rows = await prisma.guessSongSession.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds }, status: 'COMPLETED', completedAt: { not: null }, isValid: true, riskScore: { lt: GUESS_SONG_RISK_THRESHOLD } },
        _max: { maxStreak: true },
      })
      rows.forEach((row) => metrics.set(row.userId, safeMetric(row._max.maxStreak)))
      return metrics
    }
    case 'DUEL_WIN_COUNT': {
      const rows = await prisma.guessSongDuelStats.findMany({ where: { userId: { in: userIds } }, select: { userId: true, wins: true } })
      rows.forEach((row) => metrics.set(row.userId, row.wins))
      return metrics
    }
    case 'WANT_LISTEN_MAX_STREAK': {
      const rows = await prisma.wantListenStats.groupBy({ by: ['userId'], where: { userId: { in: userIds } }, _max: { maxStreak: true } })
      rows.forEach((row) => metrics.set(row.userId, safeMetric(row._max.maxStreak)))
      return metrics
    }
    case 'CONCERT_ATTENDANCE_COUNT': {
      const rows = await prisma.userMusicConcert.groupBy({ by: ['userId'], where: { userId: { in: userIds } }, _count: { _all: true } })
      rows.forEach((row) => metrics.set(row.userId, row._count._all))
      return metrics
    }
    case 'CONCERT_SHOW_ATTENDED':
    case 'CONCERT_TOUR_ATTENDED': {
      const config = configJson && typeof configJson === 'object' && !Array.isArray(configJson) ? configJson as { concertId?: unknown; tourId?: unknown } : null
      const rows = await prisma.userMusicConcert.findMany({
        where: {
          userId: { in: userIds },
          ...(ruleType === 'CONCERT_SHOW_ATTENDED'
            ? { concertId: typeof config?.concertId === 'string' ? config.concertId : '__invalid__' }
            : { MusicConcert: { tourId: typeof config?.tourId === 'string' ? config.tourId : '__invalid__' } }),
        },
        select: { userId: true },
      })
      rows.forEach((row) => metrics.set(row.userId, 1))
      return metrics
    }
    case 'RATING_COUNT': {
      const rows = await prisma.rating.groupBy({ by: ['userId'], where: { userId: { in: userIds } }, _count: { _all: true } })
      rows.forEach((row) => metrics.set(row.userId, row._count._all))
      return metrics
    }
    case 'TOPIC_ACTIVITY_PARTICIPATION_COUNT': {
      const rows = await prisma.topicActivitySubmission.groupBy({
        by: ['userId', 'activityId'],
        where: { userId: { in: userIds }, status: 'APPROVED', commentDeletedAt: null, Comment: { is: { parentId: null, isDeleted: false } }, Activity: { type: 'TOPIC_ACTIVITY', status: { not: 'CANCELLED' } } },
      })
      rows.forEach((row) => metrics.set(row.userId, (metrics.get(row.userId) || 0) + 1))
      return metrics
    }
    // Shun Master cumulative amounts, batched for historical backfill. The
    // single-user loaders in badge-metrics.ts stay authoritative for the normal
    // event path; both read the same round table so they can never disagree.
    case 'SHUN_STOLEN_TOTAL': {
      const rows = await prisma.shunMasterRound.groupBy({
        by: ['actorId'], where: { actorId: { in: userIds } }, _sum: { amount: true },
      })
      rows.forEach((row) => metrics.set(row.actorId, Math.max(0, row._sum.amount ?? 0)))
      return metrics
    }
    case 'SHUN_VICTIM_TOTAL': {
      const rows = await prisma.shunMasterRound.groupBy({
        by: ['victimId'], where: { victimId: { in: userIds } }, _sum: { amount: true },
      })
      rows.forEach((row) => metrics.set(row.victimId, Math.max(0, row._sum.amount ?? 0)))
      return metrics
    }
    case 'SHUN_RECOVERED_TOTAL': {
      // `recovered` only: the platform bonus is stored separately and must never
      // inflate a badge.
      const rows = await prisma.shunMasterRound.groupBy({
        by: ['victimId'], where: { victimId: { in: userIds }, result: 'SUCCESS' }, _sum: { recovered: true },
      })
      rows.forEach((row) => metrics.set(row.victimId, Math.max(0, row._sum.recovered ?? 0)))
      return metrics
    }
    case 'BADGE_SERIES_COMPLETE':
    case 'ACTIVITY_PARTICIPATION':
    case 'BADGE_OWNERSHIP':
    case 'BIRTHDAY_ZODIAC':
    case 'BIRTHDAY_TODAY':
    case 'CLINIC_CONSULTATION_STREAK':
      return metrics
  }
  return metrics
}

export async function backfillBadgeRule({ badgeId, cursor, batchSize = 200, now = new Date() }: { badgeId: string; cursor?: string | null; batchSize?: number; now?: Date }): Promise<BadgeBackfillSummary> {
  const boundedBatchSize = normalizeBackfillBatchSize(batchSize)
  const normalizedCursor = normalizeBackfillCursor(cursor)
  const badge = await prisma.badge.findUnique({
    where: { id: badgeId },
    select: {
      id: true,
      isEnabled: true,
      isActive: true,
      grantType: true,
      availableFrom: true,
      availableUntil: true,
      BadgeRule: { select: { id: true, ruleType: true, operator: true, threshold: true, secondaryThreshold: true, configJson: true, isEnabled: true, sustainedQualification: true, inactiveAfterDays: true, revokeAfterDays: true } },
    },
  })
  if (!badge || !badge.BadgeRule) throw new Error('勋章或自动规则不存在')
  const type = badge.BadgeRule.ruleType as SupportedBadgeRuleType
  const context = resolveBadgeBackfillContext(badge, type, now)
  assertBadgeBackfillConfiguration(
    { isEnabled: badge.isEnabled, isActive: badge.isActive, grantType: badge.grantType, ruleEnabled: badge.BadgeRule.isEnabled },
    context,
  )
  const { mode, historicalWindow } = context

  if (type === 'BADGE_OWNERSHIP') {
    const config = getBadgeOwnershipRuleConfig(badge.BadgeRule.configJson)
    if (!config) throw new Error('拥有指定勋章规则缺少前置勋章配置')
    const result = await backfillBadgeOwnershipRule({
      userIdsAfter: normalizedCursor,
      batchSize: boundedBatchSize,
      targetBadgeId: badgeId,
      ruleId: badge.BadgeRule.id,
      config,
      now,
    })
    return {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      ...result,
      mode,
      historicalWindow: historicalWindow ? { from: historicalWindow.from.toISOString(), until: historicalWindow.until.toISOString() } : null,
    }
  }

  if (type === 'CLINIC_CONSULTATION_STREAK') {
    const users = await prisma.user.findMany({
      where: { status: 'ACTIVE', isDeleted: false, ...(normalizedCursor ? { id: { gt: normalizedCursor } } : {}) },
      orderBy: { id: 'asc' },
      take: boundedBatchSize + 1,
      select: { id: true },
    })
    const hasMore = users.length > boundedBatchSize
    const rows = hasMore ? users.slice(0, boundedBatchSize) : users
    const summary: BadgeBackfillSummary = {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      scanned: rows.length,
      granted: 0,
      alreadyOwned: 0,
      notEligible: 0,
      failed: 0,
      failures: [],
      nextCursor: hasMore ? rows.at(-1)?.id || null : null,
      done: !hasMore,
      mode,
      historicalWindow: historicalWindow ? { from: historicalWindow.from.toISOString(), until: historicalWindow.until.toISOString() } : null,
    }
    const newlyGranted: Array<{ userId: string; recordId: string }> = []
    for (const user of rows) {
      try {
        const result = await reconcileAspirinBadgeRule({
          userId: user.id,
          rule: { ...badge.BadgeRule, badgeId, ruleType: type },
          now,
        })
        if (result.granted) {
          summary.granted += 1
          if (result.recordId) newlyGranted.push({ userId: user.id, recordId: result.recordId })
        } else if (result.qualifiedToday && result.currentStreakDays >= result.initialStreakDays) summary.alreadyOwned += 1
        else summary.notEligible += 1
      } catch (error) {
        summary.failed += 1
        summary.failures.push(`${user.id}:${error instanceof Error ? error.message : '阿士匹灵规则扫描失败'}`)
      }
    }
    for (const grant of newlyGranted) {
      await processBadgeGrantEffects({ userId: grant.userId, grants: [{ badgeId, recordId: grant.recordId }] }).catch((error) => console.error('[badge.backfill.aspirin.effects]', { userId: grant.userId, badgeId, error }))
    }
    return summary
  }

  if (type === 'BIRTHDAY_ZODIAC' || type === 'BIRTHDAY_TODAY') {
    const configuredZodiac = getZodiacFromRuleConfig(badge.BadgeRule.configJson)
    const currentZodiac = getCurrentZodiacSign(now, 'Asia/Shanghai')
    // A zodiac backfill is still an automatic grant path: it must use the
    // same current-period resolver as the daily scanner and preview. Explicit
    // historical qualification is handled only by the separate historical
    // backfill service, which records its own non-auto source.
    if (type === 'BIRTHDAY_ZODIAC' && (!configuredZodiac || configuredZodiac !== currentZodiac)) {
      return {
        badgeId,
        ruleId: badge.BadgeRule.id,
        ruleType: type,
        scanned: 0,
        granted: 0,
        alreadyOwned: 0,
        notEligible: 0,
        failed: 0,
        failures: [],
        nextCursor: null,
        done: true,
        mode: 'CURRENT',
        historicalWindow: null,
      }
    }
    const { month, day } = getTodayMonthDay(now)
    const birthdayWhere = type === 'BIRTHDAY_ZODIAC' && configuredZodiac
      ? getBirthdayWhereForZodiac(configuredZodiac)
      : { birthMonth: month, birthDay: day }
    const users = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        isDeleted: false,
        ...birthdayWhere,
        ...(normalizedCursor ? { id: { gt: normalizedCursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: boundedBatchSize + 1,
      select: { id: true, createdAt: true, birthMonth: true, birthDay: true },
    })
    const hasMore = users.length > boundedBatchSize
    const rows = hasMore ? users.slice(0, boundedBatchSize) : users
    const summary: BadgeBackfillSummary = {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      scanned: rows.length,
      granted: 0,
      alreadyOwned: 0,
      notEligible: 0,
      failed: 0,
      failures: [],
      nextCursor: hasMore ? rows.at(-1)?.id || null : null,
      done: !hasMore,
      mode: 'CURRENT',
      historicalWindow: null,
      skippedByRevoke: 0,
    }
    const rule = {
      ruleType: type,
      operator: badge.BadgeRule.operator as BadgeRuleOperatorValue,
      threshold: badge.BadgeRule.threshold,
      configJson: badge.BadgeRule.configJson,
    }
    const newlyGranted: Array<{ userId: string; recordId: string }> = []
    const historyByUserId = type === 'BIRTHDAY_ZODIAC'
      ? await loadZodiacRegrantHistory(rows.map((user) => user.id), badgeId)
      : new Map<string, ZodiacRegrantHistoryRow[]>()
    for (const user of rows) {
      if (!evaluateBadgeRule({ user, rule, now, mode: type === 'BIRTHDAY_ZODIAC' ? 'ADMIN_BACKFILL' : 'AUTO' })) {
        if (type === 'BIRTHDAY_ZODIAC' && (user.birthMonth !== null || user.birthDay !== null) && !resolveZodiac(user.birthMonth || 0, user.birthDay || 0)) {
          console.warn('[badge-rule.birthday.invalid-birthday]', { userId: user.id })
        }
        summary.notEligible += 1
        continue
      }
      if (type === 'BIRTHDAY_ZODIAC') {
        const decision = resolveZodiacBadgeGrantEligibility({
          badgeId,
          birthMonth: user.birthMonth,
          birthDay: user.birthDay,
          targetZodiac: getZodiacFromRuleConfig(badge.BadgeRule.configJson),
          history: historyByUserId.get(user.id) || [],
          now,
        })
        if (decision.hasBlockedTargetHistory) {
          summary.skippedByRevoke = (summary.skippedByRevoke || 0) + 1
          continue
        }
      }
      try {
        const result = await grantBadge({
          userId: user.id,
          badgeId,
          sourceType: 'AUTO_RULE',
          sourceId: badge.BadgeRule.id,
          grantKey: type === 'BIRTHDAY_ZODIAC'
            ? `backfill:${grantKeyForRule({ badgeId, id: badge.BadgeRule.id, ruleType: type, threshold: badge.BadgeRule.threshold, configJson: badge.BadgeRule.configJson }, now)}`
            : `backfill:${badge.BadgeRule.id}:birthday:${getShanghaiDateKey(now)}`,
          grantReason: `自动达成：${ruleDescription(rule)}`,
          obtainedAt: now,
          availabilityMode: 'CURRENT',
          deferPhase3Effects: true,
        })
        if (result.created) {
          summary.granted += 1
          newlyGranted.push({ userId: user.id, recordId: result.recordId })
        } else if (result.skipped) summary.skippedByRevoke = (summary.skippedByRevoke || 0) + 1
        else summary.alreadyOwned += 1
      } catch (error) {
        summary.failed += 1
        summary.failures.push(`${user.id}:${error instanceof Error ? error.message : '发放失败'}`)
      }
    }
    for (const grant of newlyGranted) {
      await processBadgeGrantEffects({ userId: grant.userId, grants: [{ badgeId, recordId: grant.recordId }] }).catch((error) => {
        console.error('[badge.backfill.birthday.effects]', { userId: grant.userId, badgeId, error })
      })
    }
    return summary
  }

  if (type === 'BADGE_SERIES_COMPLETE') {
    const config = badge.BadgeRule.configJson && typeof badge.BadgeRule.configJson === 'object' && !Array.isArray(badge.BadgeRule.configJson) ? badge.BadgeRule.configJson as { seriesId?: unknown } : null
    const seriesId = typeof config?.seriesId === 'string' ? config.seriesId : ''
    if (!seriesId) throw new Error('系列完成规则缺少系列配置')
    const eligibleIds = await getSeriesCompletionEligibleUserIds(seriesId)
    const candidates = eligibleIds.filter((id) => !normalizedCursor || id > normalizedCursor)
    const hasMore = candidates.length > boundedBatchSize
    const rows = (hasMore ? candidates.slice(0, boundedBatchSize) : candidates).map((id) => ({ id }))
    const summary: BadgeBackfillSummary = {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      scanned: rows.length,
      granted: 0,
      alreadyOwned: 0,
      notEligible: 0,
      failed: 0,
      failures: [],
      nextCursor: hasMore ? rows.at(-1)?.id || null : null,
      done: !hasMore,
      mode,
      historicalWindow: historicalWindow ? { from: historicalWindow.from.toISOString(), until: historicalWindow.until.toISOString() } : null,
    }
    const newlyGranted: Array<{ userId: string; badgeId: string; recordId: string }> = []
    for (const user of rows) {
      try {
        const result = await grantBadge({
          userId: user.id,
          badgeId,
          sourceType: 'AUTO_RULE',
          sourceId: badge.BadgeRule.id,
          grantKey: backfillGrantKey({ badgeId, ruleId: badge.BadgeRule.id, userId: user.id, scope: `series:${seriesId}`, mode, historicalWindow }),
          grantReason: '完成勋章系列后获得',
          availabilityMode: mode,
          ...(historicalWindow ? { historicalWindow } : {}),
          deferPhase3Effects: true,
        })
        if (result.created) {
          summary.granted += 1
          newlyGranted.push({ userId: user.id, badgeId: result.badgeId, recordId: result.recordId })
        } else summary.alreadyOwned += 1
      } catch (error) {
        summary.failed += 1
        summary.failures.push(`${user.id}:${error instanceof Error ? error.message : '发放失败'}`)
      }
    }
    // Series-completion backfill may contain multiple users. Effects are
    // intentionally processed per user so one notification never crosses users.
    for (const user of rows) {
      const userGrants = newlyGranted.filter((grant) => grant.userId === user.id).map(({ badgeId: ownedBadgeId, recordId }) => ({ badgeId: ownedBadgeId, recordId }))
      if (userGrants.length) await processBadgeGrantEffects({ userId: user.id, grants: userGrants }).catch((error) => console.error('[badge.series.backfill.effects]', { userId: user.id, error }))
    }
    return summary
  }

  if (type === 'ACTIVITY_PARTICIPATION') {
    const config = badge.BadgeRule.configJson && typeof badge.BadgeRule.configJson === 'object' && !Array.isArray(badge.BadgeRule.configJson)
      ? badge.BadgeRule.configJson as { activityId?: unknown }
      : null
    const activityId = typeof config?.activityId === 'string' ? config.activityId : ''
    if (!activityId) throw new Error('参加指定活动规则缺少活动配置')
    const result = await grantEligibleActivityBadges({ badgeId, activityId, batchSize: boundedBatchSize })
    return {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      scanned: result.scannedRegistrations,
      granted: result.granted,
      alreadyOwned: result.alreadyOwned,
      notEligible: 0,
      failed: result.failed,
      failures: result.failures,
      nextCursor: null,
      done: true,
      mode,
      historicalWindow: historicalWindow ? { from: historicalWindow.from.toISOString(), until: historicalWindow.until.toISOString() } : null,
    }
  }
  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', isDeleted: false, ...(normalizedCursor ? { id: { gt: normalizedCursor } } : {}) },
    orderBy: { id: 'asc' },
    take: boundedBatchSize + 1,
    select: { id: true, createdAt: true },
  })
  const hasMore = users.length > boundedBatchSize
  const rows = hasMore ? users.slice(0, boundedBatchSize) : users
  const metrics = mode === 'HISTORICAL_WINDOW'
    ? await getBatchHistoricalBadgeMetrics(rows, type, badge.BadgeRule.configJson, historicalWindow!)
    : await getBatchBadgeMetrics(rows, type, badge.BadgeRule.configJson)
  const summary: BadgeBackfillSummary = {
    badgeId,
    ruleId: badge.BadgeRule.id,
    ruleType: type,
    scanned: rows.length,
    granted: 0,
    alreadyOwned: 0,
    notEligible: 0,
    failed: 0,
    failures: [],
    nextCursor: hasMore ? rows.at(-1)?.id || null : null,
    done: !hasMore,
    mode,
    historicalWindow: historicalWindow ? { from: historicalWindow.from.toISOString(), until: historicalWindow.until.toISOString() } : null,
  }

  const newlyGranted: Array<{ userId: string; badgeId: string; recordId: string }> = []
  for (const user of rows) {
    const eligible = resolveBadgeBackfillEligibility({
      user,
      rule: {
        ruleType: type,
        operator: badge.BadgeRule.operator as BadgeRuleOperatorValue,
        threshold: badge.BadgeRule.threshold,
        configJson: badge.BadgeRule.configJson,
      },
      metric: metrics.get(user.id) || 0,
      now,
      mode,
    })
    if (!eligible) {
      summary.notEligible += 1
      continue
    }
    try {
      const result = await grantBadge({
        userId: user.id,
        badgeId,
        sourceType: 'AUTO_RULE',
        sourceId: badge.BadgeRule.id,
        grantKey: type === 'PRESCRIPTION_AMOUNT_DRAW_COUNT'
          ? grantKeyForRule({ ...badge.BadgeRule, badgeId, ruleType: type }, now)
          : backfillGrantKey({ badgeId, ruleId: badge.BadgeRule.id, userId: user.id, mode, historicalWindow }),
        grantReason: mode === 'HISTORICAL_WINDOW'
          ? `限定期历史资格补发：${historicalWindow!.from.toISOString()} 至 ${historicalWindow!.until.toISOString()}；${ruleDescription({ ruleType: type, threshold: badge.BadgeRule.threshold, configJson: badge.BadgeRule.configJson })}`
          : `自动达成：${ruleDescription({ ruleType: type, threshold: badge.BadgeRule.threshold, configJson: badge.BadgeRule.configJson })}`,
        availabilityMode: mode,
        ...(historicalWindow ? { historicalWindow } : {}),
        deferPhase3Effects: true,
      })
      if (result.created) {
        summary.granted += 1
        newlyGranted.push({ userId: user.id, badgeId: result.badgeId, recordId: result.recordId })
      }
      else summary.alreadyOwned += 1
    } catch (error) {
      summary.failed += 1
      summary.failures.push(`${user.id}:${error instanceof Error ? error.message : '发放失败'}`)
    }
  }
  if (newlyGranted.length) {
    // A normal backfill batch is scoped to one badge but can contain many users;
    // effects are kept isolated per user while the grant loop remains idempotent.
    for (const user of rows) {
      const grants = newlyGranted.filter((grant) => grant.userId === user.id).map(({ badgeId: ownedBadgeId, recordId }) => ({ badgeId: ownedBadgeId, recordId }))
      if (grants.length) await processBadgeGrantEffects({ userId: user.id, grants }).catch((error) => console.error('[badge.backfill.effects]', { userId: user.id, error }))
    }
  }
  return summary
}

export type BadgeRulePreview = {
  badgeId: string
  ruleId: string
  ruleType: SupportedBadgeRuleType
  operator: BadgeRuleOperatorValue
  threshold: number | null
  availability: ReturnType<typeof getBadgeAvailability>
  eligibleCount: number
  ownedCount: number
  pendingCount: number
  regrantableCount?: number
  blockedByRevokeCount?: number
  pendingUsers?: ZodiacBadgePreviewCandidate[]
  historical: {
    supported: boolean
    mode: 'CURRENT' | 'HISTORICAL_WINDOW' | 'UNSUPPORTED' | 'UPCOMING'
    basis: string
    from: string | null
    until: string | null
    message: string | null
  }
}

/**
 * Preview walks bounded user pages and uses the batch metric loader. It never
 * materializes the whole user table or grants a badge.
 */
export async function previewBadgeRule(badgeId: string, now = new Date()): Promise<BadgeRulePreview> {
  const badge = await prisma.badge.findUnique({
    where: { id: badgeId },
    select: {
      id: true,
      grantType: true,
      isEnabled: true,
      isActive: true,
      availableFrom: true,
      availableUntil: true,
      BadgeRule: { select: { id: true, ruleType: true, operator: true, threshold: true, secondaryThreshold: true, configJson: true, isEnabled: true, sustainedQualification: true, inactiveAfterDays: true, revokeAfterDays: true } },
    },
  })
  if (!badge?.BadgeRule) throw new Error('勋章或自动规则不存在')
  const type = badge.BadgeRule.ruleType as SupportedBadgeRuleType
  const context = resolveBadgeBackfillContext(badge, type, now)
  if (badge.grantType !== 'AUTO') throw new Error('只有系统自动授予勋章可以预览规则')
  if (!badge.BadgeRule.isEnabled) throw new Error('自动规则当前未启用')
  assertBadgeBackfillConfiguration(
    { isEnabled: badge.isEnabled, isActive: badge.isActive, grantType: badge.grantType, ruleEnabled: badge.BadgeRule.isEnabled },
    context,
  )
  const { availability, historicalWindow } = context
  const operator = badge.BadgeRule.operator as BadgeRuleOperatorValue
  const configuredZodiac = type === 'BIRTHDAY_ZODIAC' ? getZodiacFromRuleConfig(badge.BadgeRule.configJson) : null
  const { historicalCapability: capability, isLimited } = context
  const historical = {
    supported: capability.supported,
    mode: availability === 'UPCOMING' ? 'UPCOMING' as const : isLimited && !capability.supported ? 'UNSUPPORTED' as const : isLimited ? 'HISTORICAL_WINDOW' as const : 'CURRENT' as const,
    basis: capability.basis,
    from: historicalWindow?.from.toISOString() || null,
    until: historicalWindow?.until.toISOString() || null,
    message: availability === 'UPCOMING' ? '限定勋章尚未开始，当前没有可扫描的历史资格' : isLimited && !capability.supported ? `该规则无法可靠判断限定期历史资格：${capability.basis}` : null,
  }
  const ownedCount = await prisma.userBadge.count({ where: { badgeId, ...currentUserBadgeWhere(now), User: ACTIVE_RELATION_USER_WHERE } })
  if (availability === 'UPCOMING' || (isLimited && !capability.supported)) {
    return {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      operator,
      threshold: badge.BadgeRule.threshold,
      availability,
      eligibleCount: 0,
      ownedCount,
      pendingCount: 0,
      historical,
    }
  }

  if (type === 'BIRTHDAY_ZODIAC' && (!configuredZodiac || getCurrentZodiacSign(now, 'Asia/Shanghai') !== configuredZodiac)) {
    return {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      operator,
      threshold: null,
      availability,
      eligibleCount: 0,
      ownedCount,
      pendingCount: 0,
      historical: {
        ...historical,
        message: configuredZodiac
          ? `当前不在${configuredZodiac}星座周期内，自动发放预览没有候选`
          : '当前星座规则缺少有效配置，自动发放预览没有候选',
      },
    }
  }

  if (type === 'CLINIC_CONSULTATION_STREAK') {
    let cursor: string | undefined
    let eligibleCount = 0
    let pendingCount = 0
    while (true) {
      const users = await prisma.user.findMany({
        where: { status: 'ACTIVE', isDeleted: false, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: BACKFILL_BATCH_MAX,
        select: { id: true },
      })
      if (!users.length) break
      for (const user of users) {
        const evaluation = await reconcileAspirinBadgeRule({
          userId: user.id,
          rule: { ...badge.BadgeRule, badgeId, ruleType: type },
          now,
          applyStateTransitions: false,
        })
        const eligible = evaluation.qualifiedToday && evaluation.currentStreakDays >= evaluation.initialStreakDays
        if (eligible) {
          eligibleCount += 1
          const owned = await getSustainedBadgeOwnership(user.id, badgeId, badge.BadgeRule.id, now)
          if (!owned) pendingCount += 1
        }
      }
      cursor = users.at(-1)?.id
      if (users.length < BACKFILL_BATCH_MAX) break
    }
    return {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      operator,
      threshold: badge.BadgeRule.threshold,
      availability,
      eligibleCount,
      ownedCount,
      pendingCount,
      historical,
    }
  }

  if (type === 'BADGE_SERIES_COMPLETE') {
    const config = badge.BadgeRule.configJson && typeof badge.BadgeRule.configJson === 'object' && !Array.isArray(badge.BadgeRule.configJson) ? badge.BadgeRule.configJson as { seriesId?: unknown } : null
    const seriesId = typeof config?.seriesId === 'string' ? config.seriesId : ''
    if (!seriesId) throw new Error('系列完成规则缺少系列配置')
    const stats = await getSeriesCompletionPreview(seriesId, badgeId)
    return { badgeId, ruleId: badge.BadgeRule.id, ruleType: type, operator, threshold: null, availability, ...stats, historical }
  }
  if (type === 'ACTIVITY_PARTICIPATION') {
    const config = badge.BadgeRule.configJson && typeof badge.BadgeRule.configJson === 'object' && !Array.isArray(badge.BadgeRule.configJson)
      ? badge.BadgeRule.configJson as { activityId?: unknown }
      : null
    const activityId = typeof config?.activityId === 'string' ? config.activityId : ''
    if (!activityId) throw new Error('参加指定活动规则缺少活动配置')
    const stats = await getActivityParticipationBadgeStats({ badgeId, activityId })
    return { badgeId, ruleId: badge.BadgeRule.id, ruleType: type, operator, threshold: null, availability, ...stats, historical }
  }
  if (type === 'BADGE_OWNERSHIP') {
    const config = getBadgeOwnershipRuleConfig(badge.BadgeRule.configJson)
    if (!config) throw new Error('拥有指定勋章规则缺少前置勋章配置')
    const stats = await getBadgeOwnershipRuleStats({ targetBadgeId: badgeId, config, now, batchSize: BACKFILL_BATCH_MAX })
    return { badgeId, ruleId: badge.BadgeRule.id, ruleType: type, operator, threshold: null, availability, ...stats, historical }
  }
  if (type === 'BIRTHDAY_ZODIAC' || type === 'BIRTHDAY_TODAY') {
    const { month, day } = getTodayMonthDay(now)
    const birthdayWhere = type === 'BIRTHDAY_ZODIAC' && configuredZodiac
      ? getBirthdayWhereForZodiac(configuredZodiac)
      : { birthMonth: month, birthDay: day }
    let cursor: string | undefined
    let eligibleCount = 0
    let pendingCount = 0
    let regrantableCount = 0
    let blockedByRevokeCount = 0
    const pendingUsers: ZodiacBadgePreviewCandidate[] = []
    const rule = {
      ruleType: type,
      operator,
      threshold: badge.BadgeRule.threshold,
      configJson: badge.BadgeRule.configJson,
    }
    while (true) {
      const users = await prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          isDeleted: false,
          ...birthdayWhere,
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take: BACKFILL_BATCH_MAX,
        select: { id: true, uid: true, nickname: true, nicknameModerationStatus: true, nicknameViolationDisplay: true, birthMonth: true, birthDay: true },
      })
      if (!users.length) break
      const eligibleUsers = users.filter((user) => evaluateBadgeRule({ user, rule, now, mode: type === 'BIRTHDAY_ZODIAC' ? 'ADMIN_BACKFILL' : 'AUTO' }))
      eligibleCount += eligibleUsers.length
      const historyByUserId = type === 'BIRTHDAY_ZODIAC'
        ? await loadZodiacRegrantHistory(eligibleUsers.map((user) => user.id), badgeId)
        : new Map<string, ZodiacRegrantHistoryRow[]>()
      for (const user of eligibleUsers) {
        const decision = type === 'BIRTHDAY_ZODIAC'
          ? resolveZodiacBadgeGrantEligibility({
              badgeId,
              birthMonth: user.birthMonth,
              birthDay: user.birthDay,
              targetZodiac: configuredZodiac,
              history: historyByUserId.get(user.id) || [],
              now,
            })
          : null
        if (decision && decision.hasBlockedTargetHistory) {
          blockedByRevokeCount += 1
          continue
        }
        pendingCount += 1
        if (decision?.regrantDecision.reason === 'INCIDENT_REVOKED') regrantableCount += 1
        if (pendingUsers.length < 100) {
          pendingUsers.push({
            userId: user.id,
            uid: user.uid,
            displayName: getPublicUserDisplayName(user),
            birthday: toBirthdayLabel(user.birthMonth, user.birthDay),
            zodiac: resolveZodiac(user.birthMonth || 0, user.birthDay || 0),
            status: decision?.regrantDecision.reason === 'INCIDENT_REVOKED' ? 'INCIDENT_REGRANT' : 'PENDING',
            revokeReason: decision?.regrantDecision.revokeReason || null,
          })
        }
      }
      cursor = users.at(-1)?.id
      if (users.length < BACKFILL_BATCH_MAX) break
    }
    return {
      badgeId,
      ruleId: badge.BadgeRule.id,
      ruleType: type,
      operator,
      threshold: null,
      availability,
      eligibleCount,
      ownedCount,
      pendingCount,
      regrantableCount,
      blockedByRevokeCount,
      pendingUsers,
      historical,
    }
  }
  let cursor: string | undefined
  let eligibleCount = 0
  let pendingCount = 0
  while (true) {
    const users = await prisma.user.findMany({
      where: { status: 'ACTIVE', isDeleted: false, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: BACKFILL_BATCH_MAX,
      select: { id: true, createdAt: true },
    })
    if (!users.length) break
    const metrics = historicalWindow
      ? await getBatchHistoricalBadgeMetrics(users, type, badge.BadgeRule.configJson, historicalWindow)
      : await getBatchBadgeMetrics(users, type, badge.BadgeRule.configJson)
    const eligibleIds = users
      .filter((user) => resolveBadgeBackfillEligibility({
        user,
        rule: { ruleType: type, operator, threshold: badge.BadgeRule!.threshold, configJson: badge.BadgeRule!.configJson },
        metric: metrics.get(user.id) || 0,
        now,
        mode: context.mode,
      }))
      .map((user) => user.id)
    eligibleCount += eligibleIds.length
    if (eligibleIds.length) {
      const ownedEligibleCount = await prisma.userBadge.count({
        where: { badgeId, userId: { in: eligibleIds }, ...currentUserBadgeWhere(now) },
      })
      pendingCount += Math.max(0, eligibleIds.length - ownedEligibleCount)
    }
    cursor = users.at(-1)?.id
    if (users.length < BACKFILL_BATCH_MAX) break
  }
  return {
    badgeId,
    ruleId: badge.BadgeRule.id,
    ruleType: type,
    operator,
    threshold: badge.BadgeRule.threshold,
    availability,
    eligibleCount,
    ownedCount,
    pendingCount,
    historical,
  }
}

export function normalizeBackfillBatchSize(value: number | undefined) {
  const normalized = value === undefined ? 200 : value
  if (!Number.isSafeInteger(normalized) || normalized < BACKFILL_BATCH_MIN || normalized > BACKFILL_BATCH_MAX) {
    throw new Error(`批量补发数量必须是 ${BACKFILL_BATCH_MIN} 到 ${BACKFILL_BATCH_MAX} 的整数`)
  }
  return normalized
}

export function normalizeBackfillCursor(value: string | null | undefined) {
  if (value === undefined || value === null || value === '') return undefined
  const normalized = value.trim()
  if (normalized !== value || normalized.length > 191 || /[\u0000-\u001f\u007f]/.test(normalized)) throw new Error('批量补发游标格式无效')
  return normalized || undefined
}

export const BADGE_RULE_EVENT_MAP = EVENT_RULE_TYPES
export const SUPPORTED_BADGE_RULE_TYPES = BADGE_RULE_TYPES_WITH_SPECIAL
