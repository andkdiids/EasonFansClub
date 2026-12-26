import { Prisma, type PointActionType } from '@prisma/client'
import {
  REGISTRATION_FEE_SOURCE_OPTIONS,
  type RegistrationFeeAmounts, type RegistrationFeeBreakdown, type RegistrationFeeCategory,
} from './registration-fee-constants'

// Explicit ledger semantics, not descriptions or reward rank. Growth registry
// imports registration-fee, so keep the daily task codes here and regression-test
// the registry's current daily codes without introducing an import cycle.
export const DAILY_FEE_GROWTH_TASK_CODES = [
  'DAILY_GAME', 'DAILY_COMMENT', 'POST_LIKE_ACTIVE', 'CONTENT_SHARE_ACTIVE', 'PUBLISH_POST_ACTIVE',
  'POST_LIKED', 'POST_COMMENT_RECEIVED', 'COMMENT_LIKED', 'SALON_LIKED', 'SONG_REVIEW_LIKED',
  'BEAD_LIKED', 'LISTEN_DUEL_BRANCH',
] as const
const growthActions = ['GROWTH_REWARD', 'GROWTH_REWARD_REVERSAL'] satisfies PointActionType[]
const actionCategories: ReadonlyArray<{category: RegistrationFeeCategory; actions: readonly PointActionType[]}> = [
  {category:'checkin',actions:['DAILY_CHECK_IN','CONTINUOUS_CHECK_IN_BONUS','CHECK_IN_MAKEUP']},
  {category:'prescription',actions:['ENTERTAINMENT_DAILY_DRAW']},
  {category:'shun',actions:['SHUN_STEAL','SHUN_RECOVERY','SHUN_COMPENSATION','SHUN_BONUS','SHUN_ITEM_PACK_PURCHASE']},
  {category:'dailyActivity',actions:['POST_CREATE','REPLY_CREATE','POST_LIKE_RECEIVED','POST_DAILY_FIRST','POST_COMMENT_DAILY','POST_COMMENT_RECEIVED','COMMENT_POST','COMMENT_REVOKE']},
  {category:'event',actions:['ACTIVITY_REGISTRATION_FEE','ACTIVITY_REGISTRATION_REFUND','ACTIVITY_LOTTERY_PRIZE','TOPIC_ACTIVITY_REWARD']},
  {category:'creator',actions:['AVATAR_FRAME_CREATOR_SETTLEMENT']},
  {category:'pharmacy',actions:['PHARMACY_DRAW_COST','PHARMACY_PRIZE_REWARD','PHARMACY_DUPLICATE_RECYCLE']},
  {category:'market',actions:['AVATAR_FRAME_PURCHASE','AVATAR_FRAME_RENEWAL','MATERIAL_REDEMPTION','MATERIAL_REDEMPTION_REFUND','BADGE_EXCHANGE']},
  {category:'growth',actions:[...growthActions,'ACTIVITY_REWARD']},
  {category:'leaderboard',actions:['LEADERBOARD_WEEKLY_REWARD','LEADERBOARD_MONTHLY_REWARD']},
  {category:'entertainment',actions:['GUESS_SONG_DUEL_WIN']},
  {category:'system',actions:['ADMIN_ADJUST','GLOBAL_POINTS_GRANT','REGISTER','LOGIN']},
]

// Canonical business-key prefixes written by both packet settlement paths,
// ordinary redemption and administrator UserReward. Prefix rules precede broad
// actions: unknown generic USER_REWARD goes to other rather than guessing.
const specific = [
  Prisma.sql`WHEN action = 'USER_REWARD' AND businessKey LIKE 'redemption:packet-%' THEN 'packet'`,
  Prisma.sql`WHEN action = 'USER_REWARD' AND businessKey LIKE 'redemption:%' THEN 'redemption'`,
  Prisma.sql`WHEN action = 'USER_REWARD' AND businessKey LIKE 'user-reward:%' THEN 'system'`,
  Prisma.sql`WHEN action IN (${Prisma.join(growthActions)}) AND growthTaskCode = 'DAILY_CHECKIN' THEN 'checkin'`,
  Prisma.sql`WHEN action IN (${Prisma.join(growthActions)}) AND growthTaskCode = 'DAILY_PRESCRIPTION' THEN 'prescription'`,
  Prisma.sql`WHEN action IN (${Prisma.join(growthActions)}) AND growthTaskCode IN (${Prisma.join(DAILY_FEE_GROWTH_TASK_CODES)}) THEN 'dailyActivity'`,
]
/** Use one expression for aggregate and filtered pagination, including ELSE for
 * legacy/unknown future actions and NULL structured source fields. */
export const registrationFeeSourceCategorySql = Prisma.sql`CASE
  ${Prisma.join([...specific,...actionCategories.map(({category,actions})=>Prisma.sql`WHEN action IN (${Prisma.join(actions)}) THEN ${category}`)],' ')}
  ELSE 'other' END`

export type FeeAggregateRow = {category: string; count: bigint | number; income: Prisma.Decimal | bigint | number; expense: Prisma.Decimal | bigint | number}
const empty = (): RegistrationFeeAmounts => ({count:0,income:0,expense:0,net:0})
export function feeAggregateNumber(value: bigint | number | Prisma.Decimal) {
  const numeric=Number(value)
  if(!Number.isSafeInteger(numeric)||numeric<0)throw new Error('REGISTRATION_FEE_AGGREGATE_INVALID')
  return numeric
}
export function buildRegistrationFeeBreakdown(rows: FeeAggregateRow[], asOf: Date): RegistrationFeeBreakdown {
  const sources=REGISTRATION_FEE_SOURCE_OPTIONS.filter(option=>option.value!=='all').map(option=>({category:option.value as RegistrationFeeCategory,...empty()}))
  const byCategory=new Map(sources.map(row=>[row.category,row]))
  const total=empty()
  for(const row of rows) {
    const target=byCategory.get(row.category as RegistrationFeeCategory) || byCategory.get('other')!
    const values={count:feeAggregateNumber(row.count),income:feeAggregateNumber(row.income),expense:feeAggregateNumber(row.expense)}
    target.count=feeAggregateNumber(target.count+values.count)
    target.income=feeAggregateNumber(target.income+values.income)
    target.expense=feeAggregateNumber(target.expense+values.expense)
    target.net=target.income-target.expense
    total.count=feeAggregateNumber(total.count+values.count)
    total.income=feeAggregateNumber(total.income+values.income)
    total.expense=feeAggregateNumber(total.expense+values.expense)
  }
  total.net=total.income-total.expense
  return {asOf:asOf.toISOString(),total,sources}
}
