// Calendar date in Asia/Shanghai. The previous release rules remain authoritative for prior day keys.
export const FORUM_DAILY_REWARD_V2_DATE_KEY = '2026-12-10'

export function getForumDailyRewardPolicy(dateKey: string) {
  const upgraded = dateKey >= FORUM_DAILY_REWARD_V2_DATE_KEY
  return {
    upgraded,
    commentReward: upgraded ? 2 : 1, commentCap: 10,
    likeReward: 1, likeCap: upgraded ? 10 : 5,
  } as const
}
