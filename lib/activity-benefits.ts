import type { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { publicImageUrl } from '@/lib/images'
import { currentUserBadgeWhere } from '@/lib/badge-validity'
import { hasValidActivityParticipation, type ActivityParticipationCheckInSnapshot } from '@/lib/activity-participation'

export type ActivityBenefit = {
  id: string
  kind: 'BADGE' | 'FRAME'
  name: string
  imageUrl: string | null
  grantAt: string | null
  condition: 'CHECK_IN' | 'AFTER_ACTIVITY' | 'APPROVAL'
  state: 'OWNED' | 'NOT_JOINED' | 'PENDING_CHECK_IN' | 'PENDING_GRANT' | 'PENDING_APPROVAL' | 'UNAVAILABLE'
}

type Context = { id:string; type:string; status:string; endsAt:Date|null; verificationMode:string|null; rewardBadgeIds?: unknown; rewardGrantMode?: string|null; rewardGrantAt?: Date|null }
export function activityBenefitState(input:{ owned:boolean; activity:Context; registration:ActivityParticipationCheckInSnapshot|null; now:Date; condition:ActivityBenefit['condition']; approval?:string|null }): ActivityBenefit['state'] {
  if (input.owned) return 'OWNED'
  if (input.activity.status !== 'PUBLISHED') return 'UNAVAILABLE'
  if (input.condition === 'APPROVAL') return input.approval === 'APPROVED' ? 'PENDING_GRANT' : input.approval === 'PENDING' ? 'PENDING_APPROVAL' : 'NOT_JOINED'
  if (input.registration?.status !== 'ACTIVE') return 'NOT_JOINED'
  if (input.condition === 'CHECK_IN' && !hasValidActivityParticipation(input.registration,input.activity.endsAt,input.now,input.activity.verificationMode,input.activity.status)) {
    return 'PENDING_CHECK_IN'
  }
  return 'PENDING_GRANT'
}

export async function readActivityBenefits(
  activity: Context,
  viewerId: string|null|undefined,
  registration: ActivityParticipationCheckInSnapshot|null,
  approval?: string|null,
  now = new Date(),
  db: PrismaClient = prisma,
): Promise<ActivityBenefit[]> {
  const isTopic=activity.type==='TOPIC_ACTIVITY'
  const topicIds=isTopic && Array.isArray(activity.rewardBadgeIds)
    ? [...new Set(activity.rewardBadgeIds.filter((id):id is string=>typeof id==='string' && id.length>0 && id.length<=191))] : []
  const allowedBadge={ isEnabled:true, isActive:true, visibility:{not:'SECRET' as const} }
  const [bound,frame,topicBadges] = await Promise.all([
    db.activityReward.findFirst({
      where:{activityId:activity.id,type:'BADGE',enabled:true,Badge:allowedBadge},
      select:{badgeGrantAt:true,Badge:{select:{id:true,name:true,iconUrl:true}}},
    }),
    db.activityAvatarFrameReward.findFirst({
      where:{activityId:activity.id,enabled:true,AvatarFrame:{status:'ACTIVE'}},
      select:{grantAt:true,AvatarFrame:{select:{id:true,name:true,imageUrl:true}}},
    }),
    topicIds.length ? db.badge.findMany({where:{id:{in:topicIds},...allowedBadge},select:{id:true,name:true,iconUrl:true}}) : [],
  ])
  const badgeIds=[...new Set([...(bound?[bound.Badge.id]:[]),...topicBadges.map(b=>b.id)])]
  const [badgeOwned,frameOwned]=await Promise.all([
    viewerId && badgeIds.length ? db.userBadge.findMany({where:{userId:viewerId,badgeId:{in:badgeIds},...currentUserBadgeWhere(now)},select:{badgeId:true}}) : [],
    viewerId && frame ? db.userAvatarFrame.findFirst({where:{userId:viewerId,avatarFrameId:frame.AvatarFrame.id,status:'ACTIVE',OR:[{expiresAt:null},{expiresAt:{gt:now}}]},select:{id:true}}) : null,
  ])
  const ownedBadges=new Set(badgeOwned.map(row=>row.badgeId))
  const participationCondition=activity.verificationMode==='NONE'?'AFTER_ACTIVITY':'CHECK_IN'
  const items:ActivityBenefit[]=[]
  if(bound) {
    items.push({
      id:bound.Badge.id,kind:'BADGE',name:bound.Badge.name,imageUrl:publicImageUrl(bound.Badge.iconUrl),
      grantAt:bound.badgeGrantAt?.toISOString()??null,condition:participationCondition,
      state:activityBenefitState({owned:ownedBadges.has(bound.Badge.id),activity,registration,now,condition:participationCondition}),
    })
  }
  const topicBadgeById=new Map(topicBadges.map(badge=>[badge.id,badge]))
  for (const id of topicIds) {
    const badge=topicBadgeById.get(id)
    if (!badge || id===bound?.Badge.id) continue
    items.push({
      id:badge.id,kind:'BADGE',name:badge.name,imageUrl:publicImageUrl(badge.iconUrl),
      grantAt:activity.rewardGrantMode==='SCHEDULED'?activity.rewardGrantAt?.toISOString()??null:null,condition:'APPROVAL',
      state:activityBenefitState({owned:ownedBadges.has(id),activity,registration,now,condition:'APPROVAL',approval}),
    })
  }
  if(frame) {
    items.push({
      id:frame.AvatarFrame.id,kind:'FRAME',name:frame.AvatarFrame.name,imageUrl:publicImageUrl(frame.AvatarFrame.imageUrl),
      grantAt:frame.grantAt?.toISOString()??null,condition:participationCondition,
      state:activityBenefitState({owned:Boolean(frameOwned),activity,registration,now,condition:participationCondition}),
    })
  }
  return items
}
