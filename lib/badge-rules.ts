import { readPrescriptionAmountBadgeConfig } from '@/lib/badge-prescription-amount'
import type { Prisma } from '@prisma/client'
import { isZodiacSign, ZODIAC_LABELS, type ZodiacSign } from '@/lib/zodiac'
import { describeBadgeOwnershipRule, normalizeBadgeOwnershipRuleConfig } from '@/lib/badge-ownership-config'
import { describeAspirinRule, getAspirinRuleConfig, validateSustainedQualificationSettings } from '@/lib/aspirin-badge-config'
import { formatCheckinOnDateRuleDescription, normalizeCheckinOnDateRuleConfig } from '@/lib/checkin-specific-date'

export const BADGE_EVALUATION_EVENTS = [
  'POST_CREATED',
  'POST_APPROVED',
  'POST_FEATURED',
  'CHECKIN_CREATED',
  'USER_LOGIN',
  'FRIENDSHIP_CREATED',
  'FOLLOW_CREATED',
  'GUESS_SONG_SESSION_FINISHED',
  'DUEL_FINISHED',
  'WANT_LISTEN_SESSION_FINISHED',
  'RATING_CREATED',
  'CONCERT_ATTENDANCE_CREATED',
  'USER_ACTIVE',
  'USER_BIRTHDAY_UPDATED',
  'CLINIC_CONSULTATION_CHANGED',
  'TOPIC_ACTIVITY_PARTICIPATION_CREATED',
  'SHUN_MASTER_SETTLED',
  'DAILY_PRESCRIPTION_CLAIMED',
] as const

export type BadgeEvaluationEvent = typeof BADGE_EVALUATION_EVENTS[number]

const BADGE_RULE_THRESHOLD_LIMITS = { min: 1, max: 1_000_000_000 } as const
/**
 * Shun Master cumulative rules use a tighter, explicitly published range and a
 * 727 default. They stay independent of each other: each badge binds its own
 * rule row, so no shared config value can couple the three thresholds.
 */
const SHUN_BADGE_THRESHOLD_LIMITS = { min: 1, max: 1_000_000 } as const
const SHUN_BADGE_DEFAULT_THRESHOLD = 727
export const SHUN_BADGE_RULE_DEFAULT_THRESHOLD = SHUN_BADGE_DEFAULT_THRESHOLD
export const SHUN_BADGE_RULE_TYPES = ['SHUN_STOLEN_TOTAL', 'SHUN_VICTIM_TOTAL', 'SHUN_RECOVERED_TOTAL'] as const
const ADMIN_BADGE_RULE_OPERATORS = ['GTE'] as const

/** All values reserved by the database/engine. The first admin release exposes only GTE. */
export const BADGE_RULE_OPERATORS = ['GTE', 'LTE', 'EQ'] as const
export const BADGE_RULE_INPUT_OPERATORS = ADMIN_BADGE_RULE_OPERATORS
export type BadgeRuleOperatorValue = typeof BADGE_RULE_OPERATORS[number]

export type BadgeRuleRegistryEntry = {
  label: string
  dataDescription: string
  metricLoader: string
  supportedOperators: readonly string[]
  events: readonly BadgeEvaluationEvent[]
  threshold: { readonly min: number; readonly max: number } | null
  /**
   * Prefilled threshold for a brand-new rule of this type. Shun Master's three
   * cumulative rules ship with 727; every other type keeps the engine default.
   */
  defaultThreshold?: number
  defaultAcquisitionDescription: (threshold: number | null, configJson?: unknown) => string
  adminSelectable?: boolean
  seriesCompletion?: boolean
  specialKind?: 'BIRTHDAY_ZODIAC' | 'BIRTHDAY_TODAY'
  group: '社区' | '挂号' | '账号' | '娱乐天空' | 'EasMusic / 演唱会' | '歌·颂' | '活动' | '系统'
  unit?: string
  targetKind?: 'CONCERT' | 'TOUR' | 'ACTIVITY'
  /** Whether the rule can be recomputed against a bounded historical window. */
  supportsHistoricalBackfill: boolean
  /**
   * Whether an administrator may switch this rule to RETAIN_WHILE_ELIGIBLE.
   * Only rule types whose current value can be re-derived from durable
   * business data qualify; relationship counts and unprovable history do not.
   */
  supportsRetentionWhileEligible: boolean
  /** Human-readable evidence source shown to administrators. */
  historicalBasis: string
}

function displayThreshold(threshold: number) {
  return Number.isSafeInteger(threshold) && threshold >= BADGE_RULE_THRESHOLD_LIMITS.min && threshold <= BADGE_RULE_THRESHOLD_LIMITS.max
    ? threshold
    : BADGE_RULE_THRESHOLD_LIMITS.min
}

/**
 * Single source of truth for the first-version rule catalog.
 * The metricLoader key is bound to the actual Prisma loaders in badge-rule-engine.ts;
 * keeping the registry itself data-only lets the admin client reuse labels safely.
 */
export const BADGE_RULE_REGISTRY = {
  POST_COUNT: {
    group: '社区', unit: '篇',
    label: '累计发帖数',
    dataDescription: '有效且已通过审核的帖子数量',
    metricLoader: 'POST_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['POST_CREATED', 'POST_APPROVED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定期内有效帖子的 createdAt 重算',
    defaultAcquisitionDescription: (threshold: number | null) => `累计发布 ${displayThreshold(threshold || 1)} 篇帖子后获得`,
  },
  FEATURED_POST_COUNT: {
    group: '社区', unit: '篇',
    label: '累计精华帖数',
    dataDescription: '有效且被设置为精华的帖子数量',
    metricLoader: 'FEATURED_POST_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['POST_APPROVED', 'POST_FEATURED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '帖子没有可靠的历史精华时间，不能证明限定期内何时成为精华',
    defaultAcquisitionDescription: (threshold: number | null) => `累计获得 ${displayThreshold(threshold || 1)} 篇精华帖后获得`,
  },
  CHECKIN_TOTAL_DAYS: {
    group: '挂号', unit: '天',
    label: '累计挂号天数',
    dataDescription: '按上海时区去重后的挂号日期数量',
    metricLoader: 'CHECKIN_TOTAL_DAYS',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['CHECKIN_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: false,
    historicalBasis: '按限定期内上海时区去重后的签到日期重算',
    defaultAcquisitionDescription: (threshold: number | null) => `累计挂号 ${displayThreshold(threshold || 1)} 天后获得`,
  },
  CHECKIN_STREAK: {
    group: '挂号', unit: '天',
    label: '连续挂号天数',
    dataDescription: '复用现有上海时区连续挂号算法的当前连续天数',
    metricLoader: 'CHECKIN_STREAK',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['CHECKIN_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定窗口内的签到日期重算最长连续天数',
    defaultAcquisitionDescription: (threshold: number | null) => `连续挂号 ${displayThreshold(threshold || 1)} 天后获得`,
  },
  CHECKIN_ON_DATE: {
    group: '挂号',
    label: '指定日期挂号',
    dataDescription: '用户在任一指定上海时区自然日完成正常挂号后自动获得；免费补签、付费补签和管理员补签不计入',
    metricLoader: 'CHECKIN_ON_DATE',
    supportedOperators: ['GTE'],
    events: ['CHECKIN_CREATED'],
    threshold: null,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: false,
    historicalBasis: '按指定日期键筛选正常挂号记录；默认不会因新增规则自动扫描历史用户，只有管理员显式执行补发时才使用',
    defaultAcquisitionDescription: (_threshold: number | null, configJson?: unknown) => formatCheckinOnDateRuleDescription(normalizeCheckinOnDateRuleConfig(configJson)),
  },
  ACCOUNT_AGE_DAYS: {
    group: '账号', unit: '天',
    label: '注册天数',
    dataDescription: '从正式注册时间到当前时间经过的完整上海时区自然日',
    metricLoader: 'ACCOUNT_AGE_DAYS',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['USER_LOGIN'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: false,
    historicalBasis: '按用户注册时间与限定期结束日重算账号年龄',
    defaultAcquisitionDescription: (threshold: number | null) => `注册满 ${displayThreshold(threshold || 1)} 天后获得`,
  },
  FRIEND_COUNT: {
    group: '社区', unit: '人',
    label: '好友数',
    dataDescription: '已建立的双向好友关系数量',
    metricLoader: 'FRIEND_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['FRIENDSHIP_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '关系删除后没有历史快照，无法可靠还原限定期结束时的好友数',
    defaultAcquisitionDescription: (threshold: number | null) => `好友达到 ${displayThreshold(threshold || 1)} 位后获得`,
  },
  FOLLOWER_COUNT: {
    group: '社区', unit: '人',
    label: '粉丝数',
    dataDescription: '现有 canonical Follow 关注关系中的粉丝数量',
    metricLoader: 'FOLLOWER_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['FOLLOW_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '关系删除后没有历史快照，无法可靠还原限定期结束时的粉丝数',
    defaultAcquisitionDescription: (threshold: number | null) => `粉丝达到 ${displayThreshold(threshold || 1)} 位后获得`,
  },
  GUESS_SONG_MAX_STREAK: {
    group: '娱乐天空', unit: '题',
    label: '听听最高连击',
    dataDescription: '有效且已完成的听听对局记录中的最高连击',
    metricLoader: 'GUESS_SONG_MAX_STREAK',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['GUESS_SONG_SESSION_FINISHED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定期内已完成且有效的听听对局重算最高连击',
    defaultAcquisitionDescription: (threshold: number | null) => `听听最高连击达到 ${displayThreshold(threshold || 1)} 题后获得`,
  },
  DUEL_WIN_COUNT: {
    group: '娱乐天空', unit: '场',
    label: '1v1 对决胜场',
    dataDescription: '有效完成的听听 1v1 对决统计中的胜场数',
    metricLoader: 'DUEL_WIN_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['DUEL_FINISHED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '现有胜场统计没有逐场时间，无法可靠重建限定期胜场数',
    defaultAcquisitionDescription: (threshold: number | null) => `累计赢得 ${displayThreshold(threshold || 1)} 场听听 1v1 对决后获得`,
  },
  WANT_LISTEN_MAX_STREAK: {
    group: '娱乐天空', unit: '题',
    label: '想听最高连击',
    dataDescription: '复用想听统计表中的最高连击',
    metricLoader: 'WANT_LISTEN_MAX_STREAK',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['WANT_LISTEN_SESSION_FINISHED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '现有最高连击统计没有历史快照，无法可靠重建限定期最高连击',
    defaultAcquisitionDescription: (threshold: number | null) => `想听最高连击达到 ${displayThreshold(threshold || 1)} 题后获得`,
  },
  CONCERT_ATTENDANCE_COUNT: {
    group: 'EasMusic / 演唱会', unit: '场',
    label: '演唱会观看场次',
    dataDescription: '我的现场中现存的观演记录数量',
    metricLoader: 'CONCERT_ATTENDANCE_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['CONCERT_ATTENDANCE_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定期内 UserMusicConcert.createdAt 重算观演记录',
    defaultAcquisitionDescription: (threshold: number | null) => `累计观看 ${displayThreshold(threshold || 1)} 场演唱会后获得`,
  },
  CONCERT_SHOW_ATTENDED: {
    group: 'EasMusic / 演唱会',
    label: '观看指定演唱会',
    dataDescription: '我的现场中存在所选具体场次的观演记录',
    metricLoader: 'CONCERT_SHOW_ATTENDED',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['CONCERT_ATTENDANCE_CREATED'],
    threshold: null,
    targetKind: 'CONCERT',
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定期内添加的指定场次观演记录重算',
    defaultAcquisitionDescription: () => '观看指定演唱会后获得',
  },
  CONCERT_TOUR_ATTENDED: {
    group: 'EasMusic / 演唱会',
    label: '观看指定巡演',
    dataDescription: '我的现场中存在所选巡演任意一场的观演记录',
    metricLoader: 'CONCERT_TOUR_ATTENDED',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['CONCERT_ATTENDANCE_CREATED'],
    threshold: null,
    targetKind: 'TOUR',
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定期内添加的指定巡演观演记录重算',
    defaultAcquisitionDescription: () => '观看指定巡演任意一场后获得',
  },
  RATING_COUNT: {
    group: '歌·颂', unit: '次',
    label: '歌·颂评分次数',
    dataDescription: '歌·颂中已提交的歌曲与专辑评分数量',
    metricLoader: 'RATING_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['RATING_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按限定期内 Rating.createdAt 重算评分次数',
    defaultAcquisitionDescription: (threshold: number | null) => `累计完成 ${displayThreshold(threshold || 1)} 次歌·颂评分后获得`,
  },
  ACTIVITY_PARTICIPATION: {
    group: '活动',
    label: '参加指定活动',
    dataDescription: '无核销要求的活动在结束后以有效报名计入；需要核销的活动仅计入有效人工或二维码现场核销，活动结束后的自动核销不计入',
    metricLoader: 'ACTIVITY_PARTICIPATION',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: [],
    threshold: null,
    targetKind: 'ACTIVITY',
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按指定活动的真实资格判断：无核销要求时需活动结束且报名仍为 ACTIVE；需要核销时仅认有效人工或二维码现场核销，活动结束自动核销不计入',
    defaultAcquisitionDescription: () => '参加指定活动后获得',
  },
  TOPIC_ACTIVITY_PARTICIPATION_COUNT: {
    group: '活动', unit: '个话题活动',
    label: '话题活动参与次数',
    dataDescription: '用户至少有一条审核通过的提交时，按不同话题活动去重计数；同一活动多条评论只计 1 次',
    metricLoader: 'TOPIC_ACTIVITY_PARTICIPATION_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['TOPIC_ACTIVITY_PARTICIPATION_CREATED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: false,
    historicalBasis: '按限定期内首次获得审核通过的不同话题活动数量重算',
    defaultAcquisitionDescription: (threshold: number | null) => `累计通过 ${displayThreshold(threshold || 1)} 个不同话题活动后获得`,
  },
  BIRTHDAY_ZODIAC: {
    group: '账号',
    label: '星座',
    dataDescription: '用户当前生日属于指定星座，且上海时区当前日期处于该星座周期；已合法获得的永久勋章按保留策略继续持有',
    metricLoader: 'BIRTHDAY_ZODIAC',
    supportedOperators: ['GTE'],
    events: ['USER_LOGIN', 'USER_ACTIVE', 'USER_BIRTHDAY_UPDATED'],
    threshold: null,
    specialKind: 'BIRTHDAY_ZODIAC',
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: true,
    historicalBasis: '自动发放按发放时上海时区星座周期与用户生日所属星座共同判断；保留资格只按当前生日所属星座判断',
    defaultAcquisitionDescription: (_threshold: number | null, configJson?: unknown) => {
      const zodiac = getZodiacFromRuleConfig(configJson)
      return zodiac
        ? `用户当前生日属于${ZODIAC_LABELS[zodiac]}，且当前处于${ZODIAC_LABELS[zodiac]}周期时自动获得。`
        : '用户当前生日属于指定星座，且当前处于对应星座周期时自动获得。'
    },
  },
  BIRTHDAY_TODAY: {
    group: '账号',
    label: '生日当天',
    dataDescription: '仅在上海时区自己的生日当天满足获取条件；获得后永久保留，不再按当天资格回收',
    metricLoader: 'BIRTHDAY_TODAY',
    supportedOperators: ['GTE'],
    events: ['USER_LOGIN', 'USER_ACTIVE', 'USER_BIRTHDAY_UPDATED'],
    threshold: null,
    specialKind: 'BIRTHDAY_TODAY',
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '仅按上海时区当前月日判断获取窗口；获得后永久保留，2 月 29 日生日在非闰年不顺延',
    defaultAcquisitionDescription: () => '生日当天自动获得。',
  },
  BADGE_SERIES_COMPLETE: {
    group: '系统',
    label: '系列全收集',
    dataDescription: '拥有指定系列内全部计入完成度的勋章，不使用数值阈值',
    metricLoader: 'BADGE_SERIES_COMPLETE',
    supportedOperators: ['GTE'],
    events: [],
    threshold: null,
    adminSelectable: false,
    seriesCompletion: true,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: true,
    historicalBasis: '没有可靠的系列首次完成时间，不能用当前完成状态倒推历史资格',
    defaultAcquisitionDescription: () => '集齐指定系列全部勋章后获得',
  },
  BADGE_OWNERSHIP: {
    group: '系统',
    label: '拥有指定勋章',
    dataDescription: '当前有效拥有指定勋章，支持全部拥有、任意拥有或至少拥有 N 个',
    metricLoader: 'BADGE_OWNERSHIP',
    supportedOperators: ['GTE'],
    events: [],
    threshold: null,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按当前仍有效的 UserBadge 记录判断；已过期或已收回的勋章不计入',
    defaultAcquisitionDescription: (_threshold: number | null, configJson?: unknown) => describeBadgeOwnershipRule(configJson),
  },
  CLINIC_CONSULTATION_STREAK: {
    group: '社区', unit: '位不同用户的病例问诊',
    label: '阿士匹灵连续问诊',
    dataDescription: '仅统计「各位医师点睇」（ASK_DOCTORS）分类的有效问诊；按上海时区每日不同其他用户的病例发布者去重，自己发布的病例不计入，同一用户发布的多个病例当天仅计 1 次，每条问诊正文至少 21 字',
    metricLoader: 'CLINIC_CONSULTATION_STREAK',
    supportedOperators: ['GTE'],
    events: ['CLINIC_CONSULTATION_CHANGED'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    supportsHistoricalBackfill: false,
    supportsRetentionWhileEligible: false,
    historicalBasis: '问诊内容、病例公开状态和病例发布者会动态变化，只支持按当前真实门诊数据重算',
    defaultAcquisitionDescription: (threshold: number | null, configJson?: unknown) => describeAspirinRule(threshold, configJson),
  },
  /**
   * Shun Master cumulative rules.
   *
   * All three read the authoritative Shun round table, so history recorded
   * before this release is included without replaying any transfer, and the
   * figures survive later captures (a take that was punished still happened).
   * The threshold range is 1–1,000,000 and the shipped default is 727.
   */
  SHUN_STOLEN_TOTAL: {
    group: '挂号', unit: '挂号费',
    label: '顺大师 · 累计成功顺取',
    dataDescription: '通过顺大师成功顺取并入账的挂号费累计金额；之后被追回也不扣减，不含其他游戏或平台奖励',
    metricLoader: 'SHUN_STOLEN_TOTAL',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['SHUN_MASTER_SETTLED'],
    threshold: SHUN_BADGE_THRESHOLD_LIMITS,
    defaultThreshold: SHUN_BADGE_DEFAULT_THRESHOLD,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按 ShunMasterRound 中该用户作为顺取者的 amount 求和重算，口径与上线前历史一致',
    defaultAcquisitionDescription: (threshold: number | null) => `顺大师累计成功顺取 ${displayThreshold(threshold || SHUN_BADGE_DEFAULT_THRESHOLD)} 挂号费后获得`,
  },
  SHUN_VICTIM_TOTAL: {
    group: '挂号', unit: '挂号费',
    label: '顺大师 · 累计被顺走',
    dataDescription: '通过顺大师实际被扣除的挂号费累计金额；之后成功追回也不扣减，不含其他挂号费消费',
    metricLoader: 'SHUN_VICTIM_TOTAL',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['SHUN_MASTER_SETTLED'],
    threshold: SHUN_BADGE_THRESHOLD_LIMITS,
    defaultThreshold: SHUN_BADGE_DEFAULT_THRESHOLD,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按 ShunMasterRound 中该用户作为被顺者的 amount 求和重算，口径与上线前历史一致',
    defaultAcquisitionDescription: (threshold: number | null) => `顺大师累计被顺走 ${displayThreshold(threshold || SHUN_BADGE_DEFAULT_THRESHOLD)} 挂号费后获得`,
  },
  SHUN_RECOVERED_TOTAL: {
    group: '挂号', unit: '挂号费',
    label: '顺大师 · 累计成功追回',
    dataDescription: '成功抓捕后实际追回的挂号费累计金额；不含额外随机奖励、平台补偿、抓捕失败金额和其他收入',
    metricLoader: 'SHUN_RECOVERED_TOTAL',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['SHUN_MASTER_SETTLED'],
    threshold: SHUN_BADGE_THRESHOLD_LIMITS,
    defaultThreshold: SHUN_BADGE_DEFAULT_THRESHOLD,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: true,
    historicalBasis: '按 ShunMasterRound 中该用户作为被顺者、result=SUCCESS 的 recovered 求和重算，额外奖励不计入',
    defaultAcquisitionDescription: (threshold: number | null) => `顺大师累计成功追回 ${displayThreshold(threshold || SHUN_BADGE_DEFAULT_THRESHOLD)} 挂号费后获得`,
  },
  PRESCRIPTION_AMOUNT_DRAW_COUNT: {
    group: '娱乐天空', unit: '次',
    label: '每日处方指定金额累计领取次数',
    dataDescription: '仅统计已记入挂号费流水、单次金额完全匹配的每日处方',
    metricLoader: 'PRESCRIPTION_AMOUNT_DRAW_COUNT',
    supportedOperators: ADMIN_BADGE_RULE_OPERATORS,
    events: ['DAILY_PRESCRIPTION_CLAIMED', 'USER_LOGIN'],
    threshold: BADGE_RULE_THRESHOLD_LIMITS,
    defaultThreshold: 27,
    supportsHistoricalBackfill: true,
    supportsRetentionWhileEligible: false,
    historicalBasis: '仅追溯能关联实际到账流水的每日处方；不按挂号费余额推测',
    defaultAcquisitionDescription: (threshold: number | null, configJson?: unknown) => {
      const config = readPrescriptionAmountBadgeConfig(configJson)
      return config ? `累计${displayThreshold(threshold || 27)}次领取到${displayThreshold(config.amount)}挂号费的每日处方` : '累计领取指定金额的每日处方'
    },
  },
} as const satisfies Record<string, BadgeRuleRegistryEntry>

export type SupportedBadgeRuleType = keyof typeof BADGE_RULE_REGISTRY
export const BADGE_RULE_TYPES_WITH_SPECIAL = Object.keys(BADGE_RULE_REGISTRY) as SupportedBadgeRuleType[]
/** Rules exposed to the existing event registry and admin catalog. */
export const BADGE_RULE_TYPES = BADGE_RULE_TYPES_WITH_SPECIAL
  .filter((ruleType) => !('seriesCompletion' in BADGE_RULE_REGISTRY[ruleType]))
export const BADGE_ADMIN_RULE_TYPES = BADGE_RULE_TYPES.filter((ruleType) => !('adminSelectable' in BADGE_RULE_REGISTRY[ruleType]) || BADGE_RULE_REGISTRY[ruleType].adminSelectable !== false)

export const BADGE_RULE_TYPE_LABELS = Object.fromEntries(
  BADGE_RULE_TYPES_WITH_SPECIAL.map((ruleType) => [ruleType, BADGE_RULE_REGISTRY[ruleType].label]),
) as Record<SupportedBadgeRuleType, string>

export const BADGE_RULE_TYPE_DESCRIPTIONS = Object.fromEntries(
  BADGE_RULE_TYPES_WITH_SPECIAL.map((ruleType) => [ruleType, BADGE_RULE_REGISTRY[ruleType].dataDescription]),
) as Record<SupportedBadgeRuleType, string>

export type ParsedBadgeRule = {
  ruleType: SupportedBadgeRuleType
  operator: BadgeRuleOperatorValue
  threshold: number | null
  secondaryThreshold: number | null
  configJson: Prisma.InputJsonValue | null
  isEnabled: boolean
  /** Null keeps the rule-type default; see resolveBadgeRetentionPolicy. */
  retentionPolicy: BadgeRetentionPolicyValue | null
  sustainedQualification: boolean
  inactiveAfterDays: number | null
  revokeAfterDays: number | null
}

export const BADGE_RETENTION_POLICIES = ['PERMANENT_AFTER_GRANT', 'RETAIN_WHILE_ELIGIBLE'] as const
export type BadgeRetentionPolicyValue = typeof BADGE_RETENTION_POLICIES[number]

/**
 * Historical behaviour: earning a badge once keeps it forever. Every rule type
 * inherits this unless it already behaves differently today.
 */
export const DEFAULT_BADGE_RETENTION_POLICY: BadgeRetentionPolicyValue = 'PERMANENT_AFTER_GRANT'

/**
 * These rule families describe live eligibility rather than a one-time
 * achievement. A NULL policy on them must therefore participate in the
 * retention pass; otherwise a birthday change can never revoke the old
 * automatic source. BIRTHDAY_TODAY is intentionally excluded: its current
 * date check is an acquisition window, not a post-grant qualification.
 */
const DEFAULT_RETENTION_POLICY_BY_RULE_TYPE: Partial<Record<SupportedBadgeRuleType, BadgeRetentionPolicyValue>> = {
  BIRTHDAY_ZODIAC: 'RETAIN_WHILE_ELIGIBLE',
  BADGE_OWNERSHIP: 'RETAIN_WHILE_ELIGIBLE',
}

export const BADGE_RETENTION_POLICY_LABELS: Record<BadgeRetentionPolicyValue, string> = {
  PERMANENT_AFTER_GRANT: '永久保留',
  RETAIN_WHILE_ELIGIBLE: '持续满足条件才保留',
}

export const BADGE_RETENTION_POLICY_DESCRIPTIONS: Record<BadgeRetentionPolicyValue, string> = {
  PERMANENT_AFTER_GRANT: '达成后即永久保留，不再重新判断。',
  RETAIN_WHILE_ELIGIBLE: '持续满足条件才保留；不再满足时回收该自动来源，重新满足后重新授予。',
}

export function getDefaultBadgeRetentionPolicy(ruleType: SupportedBadgeRuleType): BadgeRetentionPolicyValue {
  return DEFAULT_RETENTION_POLICY_BY_RULE_TYPE[ruleType] || DEFAULT_BADGE_RETENTION_POLICY
}

/** BIRTHDAY_TODAY is a one-day acquisition window with permanent ownership. */
export function isAcquisitionOnlyBadgeRule(ruleType: SupportedBadgeRuleType) {
  return ruleType === 'BIRTHDAY_TODAY' || ruleType === 'CHECKIN_ON_DATE'
}

/**
 * Effective policy for a stored rule. A NULL column inherits the rule-type
 * default, which is how pre-existing rows keep their current behaviour.
 */
export function resolveBadgeRetentionPolicy(rule: {
  ruleType: SupportedBadgeRuleType
  retentionPolicy?: BadgeRetentionPolicyValue | null
}): BadgeRetentionPolicyValue {
  // Protect the birthday badge even if an old row still contains the former
  // RETAIN_WHILE_ELIGIBLE value. The date predicate must never revoke a
  // successfully acquired birthday ownership.
  if (isAcquisitionOnlyBadgeRule(rule.ruleType)) return 'PERMANENT_AFTER_GRANT'
  return rule.retentionPolicy || getDefaultBadgeRetentionPolicy(rule.ruleType)
}

/** Whether this rule type may be configured with RETAIN_WHILE_ELIGIBLE. */
export function supportsBadgeRetentionPolicy(ruleType: SupportedBadgeRuleType) {
  return !isAcquisitionOnlyBadgeRule(ruleType) && BADGE_RULE_REGISTRY[ruleType]?.supportsRetentionWhileEligible === true
}

/** Validate the administrator-supplied retention policy against the rule type. */
export function normalizeBadgeRetentionPolicy(
  value: unknown,
  ruleType: SupportedBadgeRuleType,
): { policy?: BadgeRetentionPolicyValue | null; error?: string } {
  if (value === undefined) return { policy: null }
  if (value === null) return { policy: null }
  if (typeof value !== 'string') return { error: '资格保持方式无效' }
  const normalized = value.trim().toUpperCase()
  if (!normalized) return { policy: null }
  if (!(BADGE_RETENTION_POLICIES as readonly string[]).includes(normalized)) return { error: '资格保持方式无效' }
  const policy = normalized as BadgeRetentionPolicyValue
  // Be backward compatible with old explicitly configured rows while making
  // the new birthday semantics unambiguous on the next admin save.
  if (isAcquisitionOnlyBadgeRule(ruleType) && policy === 'RETAIN_WHILE_ELIGIBLE') {
    return { policy: 'PERMANENT_AFTER_GRANT' }
  }
  if (policy === 'RETAIN_WHILE_ELIGIBLE' && !supportsBadgeRetentionPolicy(ruleType)) {
    return { error: `${BADGE_RULE_REGISTRY[ruleType]?.label || '该规则'}不能按资格持续满足回收，请选择永久保留` }
  }
  return { policy }
}

export function getZodiacFromRuleConfig(value: unknown): ZodiacSign | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = (value as Record<string, unknown>).zodiac
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toUpperCase()
  return isZodiacSign(normalized) ? normalized : null
}

function parsePositiveInteger(value: unknown, label: string,
  limits: { readonly min: number; readonly max: number } = BADGE_RULE_THRESHOLD_LIMITS) {
  const parsed = typeof value === 'number' && Number.isInteger(value)
    ? value
    : typeof value === 'string' && /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : Number.NaN
  if (!Number.isSafeInteger(parsed) || parsed < limits.min || parsed > limits.max) return { error: `${label}必须是 ${limits.min} 到 ${limits.max} 的整数` as const }
  return { value: parsed }
}

/** Normalize and validate the only rule shape exposed by the admin API. */
export function parseBadgeRuleInput(value: unknown): { rule?: ParsedBadgeRule | null; error?: string } {
  if (value === undefined) return {}
  if (value === null) return { rule: null }
  if (typeof value !== 'object' || Array.isArray(value)) return { error: '自动获取规则格式无效' }
  const body = value as Record<string, unknown>
  const ruleTypeValue = typeof body.ruleType === 'string' ? body.ruleType.toUpperCase() : ''
  const definition = (BADGE_RULE_REGISTRY as Record<string, BadgeRuleRegistryEntry>)[ruleTypeValue]
  if (!definition) return { error: '自动获取规则类型无效' }

  const operator = body.operator === undefined
    ? 'GTE'
    : typeof body.operator === 'string'
      ? body.operator.toUpperCase()
      : ''
  if (!(BADGE_RULE_OPERATORS as readonly string[]).includes(operator)) return { error: '自动获取规则操作符无效' }
  if (!definition.supportedOperators.includes(operator)) return { error: '当前版本后台仅支持达到（≥）操作符' }

  // Validated once so every rule shape below inherits the same value.
  const retention = normalizeBadgeRetentionPolicy(body.retentionPolicy, ruleTypeValue as SupportedBadgeRuleType)
  if (retention.error) return { error: retention.error }
  const retentionPolicy = retention.policy ?? null
  const sustained = ruleTypeValue === 'BIRTHDAY_TODAY' || ruleTypeValue === 'CHECKIN_ON_DATE'
    ? { sustainedQualification: false as const, inactiveAfterDays: null, revokeAfterDays: null }
    : validateSustainedQualificationSettings(body)
  if ('error' in sustained) return { error: sustained.error }
  const sustainedFields = {
    sustainedQualification: sustained.sustainedQualification,
    inactiveAfterDays: sustained.inactiveAfterDays,
    revokeAfterDays: sustained.revokeAfterDays,
  }

  if (definition.specialKind === 'BIRTHDAY_ZODIAC' || definition.specialKind === 'BIRTHDAY_TODAY') {
    const ruleLabel = definition.specialKind === 'BIRTHDAY_ZODIAC' ? '星座' : '生日当天'
    if (body.threshold !== undefined && body.threshold !== null && body.threshold !== '') return { error: `${ruleLabel}规则不需要数值阈值` }
    if (body.secondaryThreshold !== undefined && body.secondaryThreshold !== null && body.secondaryThreshold !== '') return { error: `${ruleLabel}规则不需要次级阈值` }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }

    if (definition.specialKind === 'BIRTHDAY_ZODIAC') {
      const zodiac = getZodiacFromRuleConfig(body.configJson)
      if (!zodiac) return { error: '请选择有效的所属星座' }
      return {
        rule: {
          ruleType: ruleTypeValue as SupportedBadgeRuleType,
          // BadgeRule.operator is non-null for legacy compatibility. It is
          // deliberately inert for this non-numeric rule.
          operator: 'GTE',
          threshold: null,
          secondaryThreshold: null,
          configJson: { zodiac },
          isEnabled: body.isEnabled !== false,
          retentionPolicy,
          ...sustainedFields,
        },
      }
    }

    if (body.configJson !== undefined && body.configJson !== null) {
      if (typeof body.configJson !== 'object' || Array.isArray(body.configJson) || Object.keys(body.configJson).length > 0) {
        return { error: '生日当天规则不需要星座或其他配置' }
      }
    }
    return {
      rule: {
        ruleType: ruleTypeValue as SupportedBadgeRuleType,
        operator: 'GTE',
        threshold: null,
        secondaryThreshold: null,
        configJson: {},
        isEnabled: body.isEnabled !== false,
        retentionPolicy,
        ...sustainedFields,
      },
    }
  }

  if (definition.seriesCompletion) {
    const rawConfig = body.configJson
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return { error: '系列完成规则必须指定系列' }
    const seriesId = (rawConfig as Record<string, unknown>).seriesId
    if (typeof seriesId !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(seriesId.trim())) return { error: '系列完成规则的系列标识无效' }
    if (body.threshold !== undefined && body.threshold !== null && body.threshold !== '') return { error: '系列完成规则不需要数值阈值' }
    if (body.secondaryThreshold !== undefined && body.secondaryThreshold !== null && body.secondaryThreshold !== '') return { error: '系列完成规则不需要次级阈值' }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }
    return {
      rule: {
        ruleType: ruleTypeValue as SupportedBadgeRuleType,
        operator: 'GTE',
        threshold: null,
        secondaryThreshold: null,
        configJson: { seriesId: seriesId.trim() },
        isEnabled: body.isEnabled !== false,
        retentionPolicy,
        ...sustainedFields,
      },
    }
  }

  if (ruleTypeValue === 'BADGE_OWNERSHIP') {
    if (body.threshold !== undefined && body.threshold !== null && body.threshold !== '') return { error: '拥有指定勋章规则不需要数值阈值' }
    if (body.secondaryThreshold !== undefined && body.secondaryThreshold !== null && body.secondaryThreshold !== '') return { error: '拥有指定勋章规则不需要次级阈值' }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }
    const ownershipConfig = normalizeBadgeOwnershipRuleConfig(body.configJson)
    if (ownershipConfig.error || !ownershipConfig.config) return { error: ownershipConfig.error || '拥有指定勋章规则配置无效' }
    return {
      rule: {
        ruleType: ruleTypeValue as SupportedBadgeRuleType,
        operator: 'GTE',
        threshold: null,
        secondaryThreshold: null,
        configJson: ownershipConfig.config,
        isEnabled: body.isEnabled !== false,
        retentionPolicy,
        ...sustainedFields,
      },
    }
  }

  if (ruleTypeValue === 'CHECKIN_ON_DATE') {
    if (body.threshold !== undefined && body.threshold !== null && body.threshold !== '') return { error: '指定日期挂号规则不需要数值阈值' }
    if (body.secondaryThreshold !== undefined && body.secondaryThreshold !== null && body.secondaryThreshold !== '') return { error: '指定日期挂号规则不需要次级阈值' }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }
    const config = normalizeCheckinOnDateRuleConfig(body.configJson)
    if (!config) return { error: '请至少指定一个有效日期（YYYY-MM-DD）' }
    return {
      rule: {
        ruleType: ruleTypeValue as SupportedBadgeRuleType,
        operator: 'GTE',
        threshold: null,
        secondaryThreshold: null,
        configJson: config,
        isEnabled: body.isEnabled !== false,
        retentionPolicy,
        ...sustainedFields,
      },
    }
  }

  if (definition.targetKind) {
    const rawConfig = body.configJson
    const targetLabel = definition.targetKind === 'CONCERT' ? '演唱会' : definition.targetKind === 'TOUR' ? '巡演' : '活动'
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return { error: `请选择${targetLabel}` }
    const key = definition.targetKind === 'CONCERT' ? 'concertId' : definition.targetKind === 'TOUR' ? 'tourId' : 'activityId'
    const targetId = (rawConfig as Record<string, unknown>)[key]
    if (typeof targetId !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(targetId.trim())) return { error: `请选择有效的${targetLabel}` }
    if (body.threshold !== undefined && body.threshold !== null && body.threshold !== '') return { error: `指定${targetLabel}规则不需要填写数量` }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }
    return { rule: { ruleType: ruleTypeValue as SupportedBadgeRuleType, operator: 'GTE', threshold: null, secondaryThreshold: null, configJson: { [key]: targetId.trim() }, isEnabled: body.isEnabled !== false, retentionPolicy, ...sustainedFields } }
  }

  if (ruleTypeValue === 'CLINIC_CONSULTATION_STREAK') {
    const thresholdResult = parsePositiveInteger(body.threshold, '每日不同问诊数', definition.threshold ?? BADGE_RULE_THRESHOLD_LIMITS)
    if ('error' in thresholdResult) return thresholdResult
    const streakResult = parsePositiveInteger(body.secondaryThreshold, '连续完成天数', definition.threshold ?? BADGE_RULE_THRESHOLD_LIMITS)
    if ('error' in streakResult) return streakResult
    const config = getAspirinRuleConfig(body.configJson)
    if (!config) return { error: '阿士匹灵规则必须指定 ASPIRIN_CLINIC、最低字数和连续天数配置' }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }
    return {
      rule: {
        ruleType: ruleTypeValue as SupportedBadgeRuleType,
        operator: 'GTE',
        threshold: thresholdResult.value,
        secondaryThreshold: streakResult.value,
        configJson: config,
        isEnabled: body.isEnabled !== false,
        retentionPolicy,
        ...sustainedFields,
      },
    }
  }

  const thresholdResult = parsePositiveInteger(body.threshold, '规则阈值', definition.threshold ?? BADGE_RULE_THRESHOLD_LIMITS)
  if ('error' in thresholdResult) return thresholdResult

  if (ruleTypeValue === 'PRESCRIPTION_AMOUNT_DRAW_COUNT') {
    const raw = body.configJson
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: '请填写指定领取金额' }
    const { amount, includeHistory } = raw as Record<string, unknown>
    const config = readPrescriptionAmountBadgeConfig({ amount, includeHistory, startsAt: new Date().toISOString() })
    if (!config) return { error: '指定领取金额必须是正整数，历史记录开关必须有效' }
    if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }
    return {
      rule: {
        ruleType: 'PRESCRIPTION_AMOUNT_DRAW_COUNT',
        operator: 'GTE',
        threshold: thresholdResult.value,
        secondaryThreshold: null,
        configJson: { amount: config.amount, includeHistory: config.includeHistory, ...(config.startsAt ? { startsAt: config.startsAt.toISOString() } : {}) },
        isEnabled: body.isEnabled !== false,
        retentionPolicy,
        sustainedQualification: false,
        inactiveAfterDays: null,
        revokeAfterDays: null,
      },
    }
  }

  let secondaryThreshold: number | null = null
  if (body.secondaryThreshold !== undefined && body.secondaryThreshold !== null && body.secondaryThreshold !== '') {
    const secondaryResult = parsePositiveInteger(body.secondaryThreshold, '规则次级阈值', definition.threshold ?? BADGE_RULE_THRESHOLD_LIMITS)
    if ('error' in secondaryResult) return secondaryResult
    secondaryThreshold = secondaryResult.value
  }

  if (body.configJson !== undefined && body.configJson !== null) return { error: '当前版本暂不开放自定义业务事件配置' }
  if (body.isEnabled !== undefined && typeof body.isEnabled !== 'boolean') return { error: '自动规则启用标记无效' }

  return {
    rule: {
      ruleType: ruleTypeValue as SupportedBadgeRuleType,
      operator: operator as BadgeRuleOperatorValue,
      threshold: thresholdResult.value,
      secondaryThreshold,
      configJson: null,
      isEnabled: body.isEnabled !== false,
      retentionPolicy,
      ...sustainedFields,
    },
  }
}

export function generateBadgeAcquisitionDescription(ruleType: SupportedBadgeRuleType, threshold: number | null, configJson?: unknown) {
  const definition = BADGE_RULE_REGISTRY[ruleType]
  return definition?.defaultAcquisitionDescription(threshold, configJson) || '达成自动获取条件后获得'
}

export function isSupportedBadgeRuleType(value: string): value is SupportedBadgeRuleType {
  return Object.prototype.hasOwnProperty.call(BADGE_RULE_REGISTRY, value)
}
