import type { Prisma } from '@prisma/client'

type Db = Pick<Prisma.TransactionClient,'pointLog'|'userBadgeSource'|'userBadge'|'userAvatarFrame'|'shunItemEntry'>
type Claim = { id:string; userId:string; pointsAmount:number; status:string; createdAt:Date; rewardSnapshot:Prisma.JsonValue; journal:Prisma.JsonValue }
function obj(value:unknown) {
  return value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : null
}
const id = (value:unknown): value is string => typeof value==='string' && value.length>0 && value.length<=191

// Recheck the evidence associated with this exact owner and claim after a
// lost response. Confirmed history remains valid after ordinary revocation.
export async function checkedCombinedReceipt(db:Db, claim:Claim) {
  const reward=obj(claim.rewardSnapshot), journal=obj(claim.journal)
  if (!reward || reward.type!=='COMBINED_V1' || reward.pointsAmount!==claim.pointsAmount || typeof reward.lucky!=='boolean' ||
      typeof reward.groupName!=='string' || !Array.isArray(reward.bonuses) || reward.bonuses.length>16 ||
      !journal || !Array.isArray(journal.evidence) || journal.evidence.length!==reward.bonuses.length ||
      claim.status!=='GRANTED' || !Number.isSafeInteger(claim.pointsAmount) || claim.pointsAmount<0) return null
  const pointId=journal.pointLogId
  if ((claim.pointsAmount>0 && !id(pointId)) || (claim.pointsAmount===0 && pointId!==null))return null
  const keys=new Set<number>()
  const badgeSources:string[]=[], ownedBadges:string[]=[], frames:string[]=[], shun:string[]=[]
  const checked: Array<{entry:Record<string,unknown>;bonus:Record<string,unknown>;index:number}>=[]
  for(const raw of journal.evidence) {
    const entry=obj(raw)
    if(!entry || typeof entry.assetIndex!=='number' || !Number.isSafeInteger(entry.assetIndex) || keys.has(entry.assetIndex))return null
    const index=entry.assetIndex, bonus=obj(reward.bonuses[index])
    if(!bonus || typeof bonus.name!=='string')return null
    keys.add(index)
    checked.push({entry,bonus,index})
    if(entry.kind==='SHUN_ITEMS') {
      if(bonus.kind!=='SHUN_ITEM' || bonus.status!=='GRANTED' || entry.code!==bonus.code || !id(entry.code) ||
        !Number.isSafeInteger(bonus.quantity) || (bonus.quantity as number)<1 || (bonus.quantity as number)>20 ||
        !Array.isArray(entry.ids) || entry.ids.length!==bonus.quantity || !entry.ids.every(id)) return null
      shun.push(...entry.ids)
      continue
    }
    if(!id(entry.id) || !id(entry.assetId) || entry.assetId!==bonus.id)return null
    if(entry.kind==='BADGE_SOURCE' && bonus.kind==='BADGE' && bonus.status==='GRANTED') badgeSources.push(entry.id)
    else if(entry.kind==='EXISTING_BADGE' && bonus.kind==='BADGE' && bonus.status==='ALREADY_OWNED') ownedBadges.push(entry.id)
    else if((entry.kind==='AVATAR_FRAME' && bonus.kind==='AVATAR_FRAME' && bonus.status==='GRANTED') ||
      (entry.kind==='EXISTING_FRAME' && bonus.kind==='AVATAR_FRAME' && ['ALREADY_OWNED','ALREADY_REDEEMED'].includes(String(bonus.status)))) frames.push(entry.id)
    else return null
  }
  for(const list of [badgeSources,ownedBadges,frames,shun]) if(new Set(list).size!==list.length)return null
  const [point,earned,held,frameRows,shunRows]=await Promise.all([
    id(pointId)?db.pointLog.findUnique({where:{id:pointId},select:{userId:true,points:true,before:true,after:true,businessKey:true,action:true}}):null,
    badgeSources.length?db.userBadgeSource.findMany({where:{id:{in:badgeSources},userId:claim.userId},select:{id:true,badgeId:true,sourceId:true,sourceType:true,grantedAt:true}}):[],
    ownedBadges.length?db.userBadge.findMany({where:{id:{in:ownedBadges},userId:claim.userId},select:{id:true,badgeId:true,createdAt:true}}):[],
    frames.length?db.userAvatarFrame.findMany({where:{id:{in:frames},userId:claim.userId},select:{id:true,avatarFrameId:true,sourceType:true,sourceId:true,grantedAt:true}}):[],
    shun.length?db.shunItemEntry.findMany({where:{id:{in:shun},userId:claim.userId},select:{id:true,code:true,type:true,pendingDelta:true,availableDelta:true,requestKey:true}}):[],
  ])
  const base='packet-'+claim.id
  if(claim.pointsAmount>0 && (!point || point.userId!==claim.userId || point.points!==claim.pointsAmount || point.after-point.before!==point.points ||
     point.action!=='USER_REWARD' || point.businessKey!=='redemption:'+base))return null
  const bm=new Map(earned.map(row=>[row.id,row])), hm=new Map(held.map(row=>[row.id,row]))
  const fm=new Map(frameRows.map(row=>[row.id,row])), sm=new Map(shunRows.map(row=>[row.id,row]))
  for(const {entry,index} of checked) {
    const source=base+':bonus:'+index
    if(entry.kind==='BADGE_SOURCE') {
      const row=bm.get(String(entry.id))
      if(!row || row.badgeId!==entry.assetId || row.sourceId!==source || row.sourceType!=='REDEMPTION_CODE')return null
    } else if(entry.kind==='EXISTING_BADGE') {
      const row=hm.get(String(entry.id))
      if(!row || row.badgeId!==entry.assetId || row.createdAt>claim.createdAt)return null
    } else if(entry.kind==='AVATAR_FRAME'||entry.kind==='EXISTING_FRAME') {
      const row=fm.get(String(entry.id))
      if(!row || row.avatarFrameId!==entry.assetId || row.grantedAt>claim.createdAt ||
          (entry.kind==='AVATAR_FRAME'&&(row.sourceId!==source || row.sourceType!=='REDEMPTION_CODE')) ||
          (entry.kind==='EXISTING_FRAME'&&row.sourceId===source))return null
    } else if(entry.kind==='SHUN_ITEMS') {
      for(const [unit,proofId] of (entry.ids as string[]).entries()) {
        const row=sm.get(proofId)
        if(!row || row.code!==entry.code || row.type!=='ADMIN_GRANT' || row.availableDelta!==1 || row.pendingDelta!==0 || row.requestKey!==source+':'+unit)return null
      }
    } else return null
  }
  return {id:claim.id,createdAt:claim.createdAt,status:'GRANTED' as const,pointsAmount:claim.pointsAmount,reward:claim.rewardSnapshot}
}
