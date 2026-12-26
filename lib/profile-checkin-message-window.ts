import { getShanghaiDayRange } from '@/lib/checkin'

export const PROFILE_CHECKIN_MESSAGE_WINDOWS = ['ALL', 'THREE_DAYS', 'ONLY_ME'] as const
export type ProfileCheckInMessageWindow = typeof PROFILE_CHECKIN_MESSAGE_WINDOWS[number]
export const PROFILE_CHECKIN_MESSAGE_WINDOW_LABELS: Record<ProfileCheckInMessageWindow,string> = {
  ALL:'全部可见', THREE_DAYS:'最近三天可见', ONLY_ME:'仅自己可见',
}
export function isProfileCheckInMessageWindow(value: unknown): value is ProfileCheckInMessageWindow {
  return typeof value === 'string' && PROFILE_CHECKIN_MESSAGE_WINDOWS.some(window=>window===value)
}

/** Three Beijing calendar days: today, yesterday, and the day before. */
export function profileCheckInMessageDayRange(now: Date) {
  const { start, end } = getShanghaiDayRange(now)
  return { gte:new Date(start.getTime()-2*86_400_000), lt:end }
}
