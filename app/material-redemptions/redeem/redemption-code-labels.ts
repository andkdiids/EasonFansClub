export type Reward = {
  type: 'BADGE' | 'POINTS' | 'BADGE_AND_POINTS' | 'AVATAR_FRAME'
  badgeId: string | null
  avatarFrame?: { name: string; imageUrl: string }
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
}

export type HistoryItem = {
  id: string
  campaignName: string
  code: string
  status: 'PENDING' | 'GRANTED' | 'FAILED'
  reward: Reward | null
  pointsAmount: number
  badgeGranted: boolean
  createdAt: string
  completedAt: string | null
}

export function formatTime(value: string | null) {
  if (!value) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}

export function rewardText(reward: Reward | null) {
  if (!reward) return '奖品'
  if (reward.avatarFrame) return '头像框「' + reward.avatarFrame.name + '」'
  const parts: string[] = []
  if (reward.type !== 'POINTS' && reward.badgeName) parts.push(`勋章「${reward.badgeName}」`)
  if (reward.type !== 'BADGE' && reward.pointsAmount > 0) parts.push(`${reward.pointsAmount} 挂号费`)
  return parts.join(' + ') || '奖品'
}

export function statusLabel(status: HistoryItem['status']) {
  if (status === 'GRANTED') return '已发放'
  if (status === 'FAILED') return '发放失败'
  return '发放中'
}

