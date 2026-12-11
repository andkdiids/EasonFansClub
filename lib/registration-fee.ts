import { canServiceExistingShunPack } from './shun-pack-service-attestation'
import type { PointActionType, Prisma } from '@prisma/client'
import { formatBeijingDateTimeMinute } from '@/lib/beijing-time'
import { getShanghaiDateKey, getShanghaiDayRange, parseBeijingDate, shiftShanghaiDateKey } from '@/lib/checkin'
import { prisma } from '@/lib/prisma'
import { REGISTRATION_FEE_HISTORY_PAGE_SIZE } from '@/lib/registration-fee-constants'

export { REGISTRATION_FEE_HISTORY_PAGE_SIZE }

export const LONG_TERM_PATIENT_STREAK_DAYS = 7
export const LONG_TERM_PATIENT_DAILY_BONUS = 7
export const HUNDRED_DAY_RECORD_REWARD = 100

// Legacy labels stay readable for historical PointLog rows. In particular,
// POST_LIKE_RECEIVED is no longer written by any current like route.
export const REGISTRATION_FEE_SOURCE_LABELS: Partial<Record<PointActionType, string>> = {
  AVATAR_FRAME_PURCHASE: '跳蚤市场 · 头像框兑换',
  AVATAR_FRAME_RENEWAL: '跳蚤市场 · 头像框续期',
  AVATAR_FRAME_CREATOR_SETTLEMENT: '跳蚤市场 · 创作收益到账',
  POST_CREATE: '发帖奖励',
  REPLY_CREATE: '回复奖励',
  DAILY_CHECK_IN: '每日挂号',
  CONTINUOUS_CHECK_IN_BONUS: '连续挂号奖励',
  POST_LIKE_RECEIVED: '点赞奖励',
  ADMIN_ADJUST: '管理员发放',
  USER_REWARD: '获得奖励',
  FEATURED_POST: '精选奖励',
  ACTIVITY_REWARD: '成就奖励',
  GUESS_SONG_DUEL_WIN: '听听·对决获胜',
  BADGE_EXCHANGE: '兑换奖励',
  ENTERTAINMENT_DAILY_DRAW: '每日处方',
  POST_DAILY_FIRST: '发帖奖励',
  POST_COMMENT_DAILY: '回复奖励',
  CHECK_IN_MAKEUP: '补挂号',
  MATERIAL_REDEMPTION: '物料兑换',
  MATERIAL_REDEMPTION_REFUND: '物料兑换退款',
  ACTIVITY_REGISTRATION_FEE: '活动报名挂号费',
  ACTIVITY_REGISTRATION_REFUND: '活动报名退款',
  ACTIVITY_LOTTERY_PRIZE: '活动抽奖虚拟奖品',
  PHARMACY_DRAW_COST: '天使的礼物·执药消耗',
  PHARMACY_PRIZE_REWARD: '天使的礼物·药房找零',
  PHARMACY_DUPLICATE_RECYCLE: '天使的礼物·余药回收',
  GROWTH_REWARD: '成长奖励',
  GROWTH_REWARD_REVERSAL: '成长奖励追回',
  GLOBAL_POINTS_GRANT: '全站挂号费发放',
  SHUN_STEAL: '顺大师 · 顺取',
  SHUN_RECOVERY: '顺大师 · 追回',
  SHUN_COMPENSATION: '顺大师 · 平台补偿',
  SHUN_ITEM_PACK_PURCHASE: '顺手随机道具包',
  SHUN_BONUS: '顺大师 · 额外奖励',
  LEADERBOARD_WEEKLY_REWARD: '排行榜周榜奖励',
  LEADERBOARD_MONTHLY_REWARD: '排行榜月榜奖励',
}

const COMMUNITY_REGISTRATION_FEE_SOURCE_LABELS: Partial<Record<PointActionType, string>> = {
  POST_COMMENT_RECEIVED: '帖子收到评论',
  COMMENT_POST: '评论他人帖子',
  COMMENT_REVOKE: '评论奖励追回',
}

export function getRegistrationFeeSourceLabel(action: PointActionType) {
  return REGISTRATION_FEE_SOURCE_LABELS[action] || COMMUNITY_REGISTRATION_FEE_SOURCE_LABELS[action] || '其他'
}

type RegistrationFeeAwardInput = {
  userId: string
  requestedAmount: number
  action: PointActionType
  reason: string
  now?: Date
  businessKey?: string
  postId?: string
  replyId?: string
  checkInId?: string
  activityId?: string
  activityRegistrationId?: string
  badgeId?: string
  dailyDrawId?: string
  pharmacyDrawId?: string
  pharmacyRecycleLogId?: string
  growthTaskCode?: string
  sourceEventId?: string
  reversalOfBusinessKey?: string
}

export async function awardRegistrationFee(
  tx: Prisma.TransactionClient,
  input: RegistrationFeeAwardInput,
) {
  if (!Number.isSafeInteger(input.requestedAmount) || input.requestedAmount <= 0) {
    throw new RangeError('REGISTRATION_FEE_AMOUNT_MUST_BE_POSITIVE_INTEGER')
  }

  const requestedAmount = input.requestedAmount
  const now = input.now || new Date()
  const { dateKey } = getShanghaiDayRange(now)

  if (input.businessKey) {
    const existingBeforeLock = await tx.pointLog.findUnique({ where: { businessKey: input.businessKey }, select: { id: true } })
    if (existingBeforeLock) {
      const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { points: true } })
      return { awardedAmount: 0, totalPoints: user.points, duplicate: true, dateKey }
    }
  }

  // 先用当前读锁住 User，再次检查 businessKey。这样同一用户的并发奖励会串行，
  // 但已经完成过的重复请求可以在加锁前直接返回，不再等待 User 行锁。
  const lockedUsers = await tx.$queryRaw<Array<{ id: string; points: number }>>`
    SELECT \`id\`, \`points\` FROM \`User\` WHERE \`id\` = ${input.userId} FOR UPDATE
  `
  const user = lockedUsers[0]
  if (!user) throw new Error('USER_NOT_FOUND')

  if (input.businessKey) {
    // 使用 FOR UPDATE 当前读，避免事务在加锁前建立的快照漏掉并发事务刚提交的流水。
    const existingAfterLock = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT \`id\` FROM \`PointLog\` WHERE \`businessKey\` = ${input.businessKey} LIMIT 1 FOR UPDATE
    `
    if (existingAfterLock.length > 0) {
      return { awardedAmount: 0, totalPoints: user.points, duplicate: true, dateKey }
    }
  }

  const updatedUser = await tx.user.update({
    where: { id: input.userId },
    data: { points: { increment: requestedAmount } },
    select: { points: true },
  })
  await tx.pointLog.create({
    data: {
      userId: input.userId,
      action: input.action,
      points: requestedAmount,
      before: user.points,
      after: updatedUser.points,
      reason: input.reason,
      businessKey: input.businessKey,
      dateKey,
      postId: input.postId,
      replyId: input.replyId,
      checkInId: input.checkInId,
      activityId: input.activityId,
      activityRegistrationId: input.activityRegistrationId,
      badgeId: input.badgeId,
      dailyDrawId: input.dailyDrawId,
      pharmacyDrawId: input.pharmacyDrawId,
      pharmacyRecycleLogId: input.pharmacyRecycleLogId,
      growthTaskCode: input.growthTaskCode,
      sourceEventId: input.sourceEventId,
      reversalOfBusinessKey: input.reversalOfBusinessKey,
      createdAt: now,
    },
  })
  return {
    awardedAmount: requestedAmount,
    totalPoints: updatedUser.points,
    duplicate: false,
    dateKey,
  }
}

type RegistrationFeeReversalInput = {
  userId: string
  amount: number
  reason: string
  businessKey: string
  now?: Date
  postId?: string
  replyId?: string
  action?: PointActionType
  growthTaskCode?: string
  sourceEventId?: string
  reversalOfBusinessKey?: string
}

/** Write a negative ledger entry for a previously awarded reward. */
export async function reverseRegistrationFee(
  tx: Prisma.TransactionClient,
  input: RegistrationFeeReversalInput,
) {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new RangeError('REGISTRATION_FEE_REVERSAL_AMOUNT_MUST_BE_POSITIVE_INTEGER')
  }

  const now = input.now || new Date()
  const { dateKey } = getShanghaiDayRange(now)
  await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${input.userId} FOR UPDATE`

  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { points: true } })
  const existing = await tx.pointLog.findUnique({ where: { businessKey: input.businessKey }, select: { id: true } })
  if (existing) {
    return { reversedAmount: 0, totalPoints: user.points, duplicate: true, dateKey }
  }

  const updatedUser = await tx.user.update({
    where: { id: input.userId },
    data: { points: { decrement: input.amount } },
    select: { points: true },
  })
  await tx.pointLog.create({
    data: {
      userId: input.userId,
      ...(input.action ? { action: input.action } : { action: 'COMMENT_REVOKE' }),
      points: -input.amount,
      before: user.points,
      after: updatedUser.points,
      reason: input.reason,
      businessKey: input.businessKey,
      dateKey,
      postId: input.postId,
      replyId: input.replyId,
      growthTaskCode: input.growthTaskCode,
      sourceEventId: input.sourceEventId,
      reversalOfBusinessKey: input.reversalOfBusinessKey,
      createdAt: now,
    },
  })

  return {
    reversedAmount: input.amount,
    totalPoints: updatedUser.points,
    duplicate: false,
    dateKey,
  }
}

type RegistrationFeeConsumptionInput = {
  userId: string
  amount: number
  action: PointActionType
  reason: string
  businessKey: string
  reversalOfBusinessKey?: string
  now?: Date
  checkInId?: string
  activityId?: string
  activityRegistrationId?: string
  pharmacyDrawId?: string
  pharmacyRecycleLogId?: string
}

/** Atomically consumes registration fees without ever allowing a negative balance. */
export async function consumeRegistrationFee(
  tx: Prisma.TransactionClient,
  input: RegistrationFeeConsumptionInput,
) {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new RangeError('REGISTRATION_FEE_CONSUMPTION_MUST_BE_POSITIVE_INTEGER')
  }
  const now = input.now || new Date()
  const { dateKey } = getShanghaiDayRange(now)
  await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${input.userId} FOR UPDATE`
  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { points: true } })
  const existing = await tx.pointLog.findUnique({ where: { businessKey: input.businessKey }, select: { id: true } })
  if (existing) return { consumedAmount: 0, totalPoints: user.points, duplicate: true, dateKey }
  if (user.points < input.amount) throw new RangeError('REGISTRATION_FEE_INSUFFICIENT')
  const changed = await tx.user.updateMany({
    where: { id: input.userId, points: { gte: input.amount } },
    data: { points: { decrement: input.amount } },
  })
  if (changed.count !== 1) throw new RangeError('REGISTRATION_FEE_INSUFFICIENT')
  const after = user.points - input.amount
  await tx.pointLog.create({
    data: {
      userId: input.userId,
      action: input.action,
      points: -input.amount,
      before: user.points,
      after,
      reason: input.reason,
      businessKey: input.businessKey,
      reversalOfBusinessKey: input.reversalOfBusinessKey,
      checkInId: input.checkInId,
      activityId: input.activityId,
      activityRegistrationId: input.activityRegistrationId,
      pharmacyDrawId: input.pharmacyDrawId,
      pharmacyRecycleLogId: input.pharmacyRecycleLogId,
      dateKey,
      createdAt: now,
    },
  })
  return { consumedAmount: input.amount, totalPoints: after, duplicate: false, dateKey }
}

type RegistrationFeeBalanceAdjustmentInput = {
  userId: string
  targetPoints: number
  reason: string
  now?: Date
  businessKey?: string
}

export async function adjustRegistrationFeeBalance(
  tx: Prisma.TransactionClient,
  input: RegistrationFeeBalanceAdjustmentInput,
) {
  if (!Number.isSafeInteger(input.targetPoints) || input.targetPoints < 0) {
    throw new RangeError('REGISTRATION_FEE_BALANCE_MUST_BE_NON_NEGATIVE_INTEGER')
  }

  const now = input.now || new Date()
  const { dateKey } = getShanghaiDayRange(now)
  await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${input.userId} FOR UPDATE`
  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { points: true } })
  // Replacing a balance is ambiguous while some of the user's points are held.
  // Ordinary debit/credit deltas continue to work against spendable points.
  if (canServiceExistingShunPack() && await tx.shunExclusiveChallenge.count({ where: {
    status: 'WAITING', OR: [{ actorId: input.userId }, { targetId: input.userId }],
  } })) throw new Error('SHUN_ESCROW_PENDING')
  const difference = input.targetPoints - user.points

  if (!difference) return { awardedAmount: 0, totalPoints: user.points, duplicate: false, dateKey }
  if (difference > 0) {
    return awardRegistrationFee(tx, {
      userId: input.userId,
      requestedAmount: difference,
      action: 'ADMIN_ADJUST',
      reason: input.reason,
      businessKey: input.businessKey,
      now,
    })
  }

  if (input.businessKey) {
    const existing = await tx.pointLog.findUnique({ where: { businessKey: input.businessKey }, select: { id: true } })
    if (existing) return { awardedAmount: 0, totalPoints: user.points, duplicate: true, dateKey }
  }

  const updatedUser = await tx.user.update({
    where: { id: input.userId },
    data: { points: { decrement: Math.abs(difference) } },
    select: { points: true },
  })
  await tx.pointLog.create({
    data: {
      userId: input.userId,
      action: 'ADMIN_ADJUST',
      points: difference,
      before: user.points,
      after: updatedUser.points,
      reason: input.reason,
      businessKey: input.businessKey,
      dateKey,
      createdAt: now,
    },
  })

  return { awardedAmount: difference, totalPoints: updatedUser.points, duplicate: false, dateKey }
}

export function sumPositiveRegistrationFees(records: ReadonlyArray<{ points: number }>) {
  return records.reduce((total, record) => total + (record.points > 0 ? record.points : 0), 0)
}

const registrationFeeRecordSelect = {
  id: true,
  userId: true,
  businessKey: true,
  reversalOfBusinessKey: true,
  points: true,
  action: true,
  reason: true,
  createdAt: true,
  postId: true,
  replyId: true,
  checkInId: true,
  activityId: true,
  activityRegistrationId: true,
  badgeId: true,
  dailyDrawId: true,
} satisfies Prisma.PointLogSelect

type RegistrationFeeRow = Prisma.PointLogGetPayload<{ select: typeof registrationFeeRecordSelect }>
type ShunLedgerIdentity = 'userId' | 'businessKey' | 'reversalOfBusinessKey'
type RegistrationFeeRecord = Omit<RegistrationFeeRow, ShunLedgerIdentity> & Partial<Pick<RegistrationFeeRow, ShunLedgerIdentity>>

export function getShunLedgerDisplay(record: Pick<RegistrationFeeRecord, 'action' | 'points' | ShunLedgerIdentity>) {
  const [namespace, roundId, kind, account, extra] = record.businessKey?.split(':') ?? []
  // Each signed leg is generated with a distinct event and owner-scoped business key.
  if (namespace !== 'shun' || !roundId || !record.userId || account !== record.userId || extra !== undefined) return null
  if (record.action === 'SHUN_STEAL' && kind === 'take' && record.points !== 0) {
    return record.points > 0
      ? { label: '顺大师 · 顺走', description: '顺大师 · 成功顺走' }
      : { label: '顺大师 · 被顺', description: '顺大师 · 被其他 EF 顺取' }
  }
  // The platform bonus is a separate, platform-funded leg: it has its own
  // business key, no reversal, and never debits the caught player.
  if (record.action === 'SHUN_BONUS' && kind === 'bonus' && record.points > 0) {
    return { label: '顺大师 · 额外奖励', description: '成功抓捕的额外挂号费奖励' }
  }
  if (record.reversalOfBusinessKey !== `shun:${roundId}:take:${account}`) return null
  if (record.action === 'SHUN_RECOVERY' && kind === 'recover' && record.points !== 0) {
    return record.points > 0
      ? { label: '顺大师 · 抓捕追回', description: '成功抓捕，追回被顺走的挂号费' }
      : { label: '顺大师 · 被追回', description: '顺走的挂号费已被对方追回' }
  }
  if (record.action === 'SHUN_COMPENSATION' && kind === 'compensate' && record.points > 0) {
    return { label: '顺大师 · 平台补偿', description: '顺大师抓捕结算补偿' }
  }
  return null
}

export type RegistrationFeeHistoryRange = 'all' | 'today' | 'yesterday' | 'week' | 'date'

export class RegistrationFeeHistoryQueryError extends Error {
  constructor(message = 'INVALID_REGISTRATION_FEE_HISTORY_QUERY') {
    super(message)
    this.name = 'RegistrationFeeHistoryQueryError'
  }
}

const shanghaiWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  weekday: 'short',
})

const weekdayIndex: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

function getShanghaiWeekKeyForHistory(date = new Date()) {
  const dateKey = getShanghaiDateKey(date)
  const localStart = parseBeijingDate(dateKey)
  if (!localStart) return dateKey

  const weekday = weekdayIndex[shanghaiWeekdayFormatter.format(date)] ?? 1
  const daysFromMonday = (weekday + 6) % 7
  return getShanghaiDateKey(new Date(localStart.getTime() - daysFromMonday * 24 * 60 * 60 * 1000))
}

function getShanghaiDateWindow(dateKey: string) {
  const start = parseBeijingDate(dateKey)
  if (!start) throw new RegistrationFeeHistoryQueryError('INVALID_REGISTRATION_FEE_HISTORY_DATE')
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) }
}

export function getTodayRegistrationFeeWindow(now = new Date()) {
  const { start, dateKey } = getShanghaiDayRange(now)
  return { start, end: now, dateKey }
}

export function getRegistrationFeeHistoryWindow(options: {
  range?: RegistrationFeeHistoryRange
  dateKey?: string
  now?: Date
} = {}) {
  const range = options.range || 'all'
  if (range === 'all') return { range, dateKey: null, start: null, end: null }

  if (range === 'date') {
    if (!options.dateKey) throw new RegistrationFeeHistoryQueryError('REGISTRATION_FEE_HISTORY_DATE_REQUIRED')
    const window = getShanghaiDateWindow(options.dateKey)
    return { range, dateKey: options.dateKey, ...window }
  }

  const now = options.now || new Date()
  if (range === 'today') {
    const window = getTodayRegistrationFeeWindow(now)
    return { range, dateKey: window.dateKey, start: window.start, end: window.end }
  }

  if (range === 'yesterday') {
    const dateKey = shiftShanghaiDateKey(getShanghaiDateKey(now), -1)
    const window = getShanghaiDateWindow(dateKey)
    return { range, dateKey, ...window }
  }

  if (range === 'week') {
    const dateKey = getShanghaiWeekKeyForHistory(now)
    const start = parseBeijingDate(dateKey)
    if (!start) throw new RegistrationFeeHistoryQueryError('INVALID_REGISTRATION_FEE_HISTORY_WEEK')
    return { range, dateKey, start, end: new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000) }
  }

  throw new RegistrationFeeHistoryQueryError('INVALID_REGISTRATION_FEE_HISTORY_RANGE')
}

function getRegistrationFeeRelatedId(record: RegistrationFeeRecord) {
  return record.dailyDrawId || record.checkInId || record.postId || record.replyId || record.activityId || record.badgeId || null
}

export function serializeRegistrationFeeRecord(record: RegistrationFeeRecord) {
  const displayDateTime = formatBeijingDateTimeMinute(record.createdAt)
  const shun = getShunLedgerDisplay(record)
  return {
    id: record.id,
    amount: record.points,
    sourceType: record.action,
    sourceLabel: shun?.label ?? getRegistrationFeeSourceLabel(record.action),
    description: shun?.description ?? record.reason,
    relatedId: getRegistrationFeeRelatedId(record),
    activityRegistrationId: record.activityRegistrationId,
    createdAt: record.createdAt.toISOString(),
    displayTime: displayDateTime.slice(-5),
    displayDateTime: displayDateTime.slice(5),
  }
}

export async function getTodayRegistrationFeeSummary(userId: string, now = new Date()) {
  const { start, end, dateKey } = getTodayRegistrationFeeWindow(now)
  const where = { userId, points: { gt: 0 }, createdAt: { gte: start, lt: end } } as const
  const [user, todayEarnedAggregate, records] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { points: true } }),
    prisma.pointLog.aggregate({ where, _sum: { points: true } }),
    prisma.pointLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: registrationFeeRecordSelect,
    }),
  ])

  if (!user) throw new Error('USER_NOT_FOUND')
  return {
    currentBalance: user.points,
    todayEarned: todayEarnedAggregate._sum.points || 0,
    dateKey,
    records: records.map(serializeRegistrationFeeRecord),
  }
}

export async function getRegistrationFeeHistory(userId: string, options: {
  page?: number
  pageSize?: number
  range?: RegistrationFeeHistoryRange
  dateKey?: string
  now?: Date
} = {}) {
  const pageSize = Math.min(Math.max(Math.trunc(options.pageSize || REGISTRATION_FEE_HISTORY_PAGE_SIZE) || REGISTRATION_FEE_HISTORY_PAGE_SIZE, 1), 50)
  const requestedPage = Math.max(1, Math.trunc(options.page || 1) || 1)
  const window = getRegistrationFeeHistoryWindow({ range: options.range, dateKey: options.dateKey, now: options.now })
  // Keep the full non-zero ledger here so reversals and manual balance
  // corrections retain their correct negative sign in the history page.
  const where = { userId, points: { not: 0 } } as Prisma.PointLogWhereInput
  if (window.start && window.end) where.createdAt = { gte: window.start, lt: window.end }
  const [user, total] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { points: true } }),
    prisma.pointLog.count({ where }),
  ])
  if (!user) throw new Error('USER_NOT_FOUND')

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(requestedPage, totalPages)
  const records = await prisma.pointLog.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: registrationFeeRecordSelect,
  })

  return {
    currentBalance: user.points,
    records: records.map(serializeRegistrationFeeRecord),
    page,
    pageSize,
    total,
    totalPages,
    filter: { range: window.range, dateKey: window.dateKey, timezone: 'Asia/Shanghai' as const },
  }
}
