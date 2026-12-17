/** Private notification destination. The ledger endpoint must still verify its owner. */
const idPattern = /^[A-Za-z0-9_-]{1,128}$/
const base = '/registration-fee?notice=reward'
export function rewardNoticeLink(id?: string | null) {
  return id && idPattern.test(id) ? base + '&record=' + id : base
}
export function readRewardNoticeLink(link?: string | null): {recordId: string | null} | null {
  if (link === base) return {recordId:null}
  if (!link?.startsWith(base + '&record=')) return null
  const id = link.slice((base + '&record=').length)
  return idPattern.test(id) ? {recordId:id} : null
}
export function historicalRewardKey(item: {key:string|null;type:string;activityId?:string|null}, owner:string) {
  const key=item.key || ''
  if (item.type==='ACTIVITY' && /^user-reward:[\w-]+$/.test(key))
    return {businessKey:key, alwaysFee:false, personalRewardId:key.slice(12)}
  if (item.type==='ACTIVITY' && /^global-points-grant:[\w-]+:[\w-]+$/.test(key) && key.endsWith(':'+owner))
    return {businessKey:key, alwaysFee:true, personalRewardId:null}
  if (item.type==='ACTIVITY' && item.activityId && idPattern.test(item.activityId) && /^topic-activity-reward:[\w-]+$/.test(key))
    return {businessKey:'topic-activity:'+item.activityId+':'+owner+':points',alwaysFee:false,personalRewardId:null}
  if (item.type==='ACTIVITY' && /^activity-lottery-prize:[\w-]+$/.test(key))
    return {businessKey:key,alwaysFee:false,personalRewardId:null}
  if (item.type==='SYSTEM' && /^avatar-frame-settlement:[\w-]+$/.test(key))
    return {businessKey:key,alwaysFee:true,personalRewardId:null}
  if (item.type==='SYSTEM' && /^redemption-success:[\w-]+$/.test(key))
    return {businessKey:'redemption:'+key.slice('redemption-success:'.length), alwaysFee:false, personalRewardId:null}
  if (item.type==='SYSTEM' && /^notify:leaderboard:(weekly|monthly):/.test(key) && key.endsWith(':'+owner))
    return {businessKey:key.slice(7), alwaysFee:true, personalRewardId:null}
  return null
}
