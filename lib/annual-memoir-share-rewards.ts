import { topicRewardReleaseDue, type TopicRewardReleaseTimingInput } from './topic-activity-reward-timing'

export type MemoirShareRewardConfig = {
  year: number
  publishedYear: number | null
  enabled: boolean
  settlementAt: Date
  annualBadgeId: string | null
}

// Only the formal 2026 edition adopted the share-based annual medal rule.
// Earlier preview/test drafts and other editions keep their original behavior.
export function uses2026MemoirShareRewards(config: MemoirShareRewardConfig | null | undefined): config is MemoirShareRewardConfig & { enabled: true; year: 2026; publishedYear: 2026 } {
  return Boolean(config?.enabled && config.year === 2026 && config.publishedYear === config.year)
}

export const december22Start = Date.parse('2026-12-22T00:00:00+08:00')
export const december22End = Date.parse('2026-12-23T00:00:00+08:00')

export function effectiveMemoirShareRewardTiming(activity: TopicRewardReleaseTimingInput, config: MemoirShareRewardConfig | null | undefined) {
  if (!uses2026MemoirShareRewards(config)) return activity
  // Existing administrator-configured settlement minute is the default;
  // never accidentally fall through to IMMEDIATE for the formal 2026 cohort.
  if (activity.rewardGrantMode === 'SCHEDULED') {
    const value = activity.rewardGrantAt
    const patched = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : Number.NaN
    return patched >= december22Start ? activity : { rewardGrantMode: 'SCHEDULED', rewardGrantAt: null }
  }
  const minute = config.settlementAt.getTime()
  return { rewardGrantMode: 'SCHEDULED', rewardGrantAt: minute >= december22Start && minute < december22End ? config.settlementAt : null }
}

export function memoirShareRewardReleaseDue(activity: TopicRewardReleaseTimingInput, config: MemoirShareRewardConfig | null | undefined, now: Date) {
  return topicRewardReleaseDue(effectiveMemoirShareRewardTiming(activity, config), now)
}
