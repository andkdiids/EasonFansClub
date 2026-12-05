export const PROFILE_POST_WINDOWS = ['ALL', 'SIX_MONTHS', 'THREE_MONTHS', 'ONE_MONTH', 'THREE_DAYS', 'ONLY_ME'] as const
export type ProfilePostWindow = typeof PROFILE_POST_WINDOWS[number]

export const PROFILE_POST_WINDOW_LABELS: Record<ProfilePostWindow, string> = {
  ALL: '全部',
  SIX_MONTHS: '最近半年',
  THREE_MONTHS: '最近三个月',
  ONE_MONTH: '最近一个月',
  THREE_DAYS: '最近三天',
  ONLY_ME: '仅自己可见',
}

export function isProfilePostWindow(value: unknown): value is ProfilePostWindow {
  return typeof value === 'string' && PROFILE_POST_WINDOWS.some((window) => window === value)
}

const HOUR_MS = 3_600_000
const BEIJING_OFFSET_MS = 8 * HOUR_MS
const monthsByWindow = { ONE_MONTH: 1, THREE_MONTHS: 3, SIX_MONTHS: 6 } as const

/**
 * Inclusive lower bound. Three days is a rolling 72 hours. A month window
 * subtracts calendar months at the same Beijing time, clamping the date
 * to the target month's last day. UTC arithmetic avoids the host TZ.
 */
export function profilePostWindowCutoff(
  window: Exclude<ProfilePostWindow, 'ALL' | 'ONLY_ME'>,
  now: Date,
): Date {
  if (window === 'THREE_DAYS') return new Date(now.getTime() - 72 * HOUR_MS)

  const local = new Date(now.getTime() + BEIJING_OFFSET_MS)
  const originalDay = local.getUTCDate()
  local.setUTCDate(1)
  local.setUTCMonth(local.getUTCMonth() - monthsByWindow[window])
  const lastDay = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate()
  local.setUTCDate(Math.min(originalDay, lastDay))
  return new Date(local.getTime() - BEIJING_OFFSET_MS)
}
