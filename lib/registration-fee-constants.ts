export const REGISTRATION_FEE_HISTORY_PAGE_SIZE = 20

export const REGISTRATION_FEE_SOURCE_OPTIONS = [
  { value: 'all', label: '全部来源' },
  { value: 'checkin', label: '每日挂号' },
  { value: 'prescription', label: '每日处方' },
  { value: 'shun', label: '顺大师' },
  { value: 'dailyActivity', label: '每日活动' },
  { value: 'event', label: '活动中心' },
  { value: 'packet', label: '口令红包' },
  { value: 'creator', label: '创作者收益' },
  { value: 'pharmacy', label: '天使的礼物' },
  { value: 'market', label: '商城兑换' },
  { value: 'growth', label: '成长与成就' },
  { value: 'leaderboard', label: '排行榜奖励' },
  { value: 'entertainment', label: '娱乐天空' },
  { value: 'redemption', label: '兑换码奖励' },
  { value: 'system', label: '系统发放及调整' },
  { value: 'other', label: '其他' },
] as const

export const REGISTRATION_FEE_DATE_OPTIONS = [
  { value: 'all', label: '全部历史' },
  { value: 'today', label: '今日' },
  { value: 'yesterday', label: '昨日' },
  { value: 'week', label: '本周' },
] as const

export type RegistrationFeeHistoryRange = typeof REGISTRATION_FEE_DATE_OPTIONS[number]['value'] | 'date'
export type RegistrationFeeCategoryFilter = typeof REGISTRATION_FEE_SOURCE_OPTIONS[number]['value']
export type RegistrationFeeCategory = Exclude<RegistrationFeeCategoryFilter, 'all'>
export type RegistrationFeeAmounts = { count: number; income: number; expense: number; net: number }
export type RegistrationFeeBreakdown = {
  asOf: string
  total: RegistrationFeeAmounts
  sources: Array<RegistrationFeeAmounts & { category: RegistrationFeeCategory }>
}
export function isRegistrationFeeCategoryFilter(value: unknown): value is RegistrationFeeCategoryFilter {
  return REGISTRATION_FEE_SOURCE_OPTIONS.some(option=>option.value===value)
}
