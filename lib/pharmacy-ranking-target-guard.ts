import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { captureNewPharmacyRankingPeriod, readCurrentRankingTargets, readPharmacyRankingSnapshot, type CampaignSnapshotSource } from '@/lib/pharmacy-ranking-projection'
import type { PharmacyRankingTarget } from '@/lib/pharmacy-ranking-core'

type Campaign=CampaignSnapshotSource & {status:string}
type Db=Prisma.TransactionClient
export type RankingTargetMutation={ campaignId:string; before:PharmacyRankingTarget[]; frozen:PharmacyRankingTarget[]|null; evidence:string }

export function rankingPeriodHasStarted(campaign:Pick<Campaign,'status'|'startsAt'>,now:Date) {
  return campaign.status!=='DRAFT'&&(!campaign.startsAt||campaign.startsAt<=now)
}

/** Caller holds the same campaign row lock as draws. Guard runs before all admin target mutations. */
export async function beginRankingTargetMutation(tx:Db,campaign:Campaign,now=new Date()):Promise<RankingTargetMutation|null>{
  if(process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED!=='1')return null
  const current = (await tx.$queryRaw<Campaign[]>`SELECT id,title,visualUrl,startsAt,endsAt,status,createdAt FROM PharmacyCampaign WHERE id=${campaign.id} FOR UPDATE`)[0]
  if(!current)return null
  const readPeriod=async()=> (await tx.$queryRaw<{targetEvidence:string;targets:Prisma.JsonValue}[]>`SELECT targetEvidence,targets FROM PharmacyRankingPeriod WHERE campaignId=${current.id} FOR UPDATE`)[0]
  let period=await readPeriod()
  if(!period&&!rankingPeriodHasStarted(current,now))return null
  if(!period){
    await captureNewPharmacyRankingPeriod(tx,current)
    period=await readPeriod()
  }
  const before=(await readCurrentRankingTargets(tx,campaign.id)).targets
  const snapshot=period?readPharmacyRankingSnapshot({...period,targets:typeof period.targets==='string'?JSON.parse(period.targets):period.targets}):null
  return {campaignId:campaign.id,before,frozen:snapshot?.evidence==='VERIFIED'?[...snapshot.targets]:null,evidence:snapshot?.evidence??'HISTORICAL_INCOMPLETE'}
}

function canonical(targets:readonly PharmacyRankingTarget[]) {
  return [...targets].sort((a,b)=>a.badgeId.localeCompare(b.badgeId)).map(t=>({badgeId:t.badgeId,hidden:t.hidden,limited:t.limited}))
}
export function rankingTargetImpact(context:RankingTargetMutation,after:readonly PharmacyRankingTarget[],operatorId:string,operation:string){
  const before=canonical(context.before),next=canonical(after),frozen=context.frozen?canonical(context.frozen):null
  if(JSON.stringify(before)===JSON.stringify(next))return null
  const beforeMap=new Map(before.map(row=>[row.badgeId,row])),afterMap=new Map(next.map(row=>[row.badgeId,row]))
  const removed=before.filter(row=>!afterMap.has(row.badgeId)).length
  const added=next.filter(row=>!beforeMap.has(row.badgeId)).length
  const changed=next.filter(row=>{const old=beforeMap.get(row.badgeId);return old&&(old.hidden!==row.hidden||old.limited!==row.limited)}).length
  const unavailable=frozen?.filter(row=>!afterMap.has(row.badgeId)).length??null
  const confirmation=createHash('sha256').update(JSON.stringify({campaignId:context.campaignId,operatorId,operation,before,next,frozen,evidence:context.evidence})).digest('hex')
  return {confirmation,removed,added,changed,unavailable,evidence:context.evidence,before,next,frozen}
}

export async function finishRankingTargetMutation(tx:Db,context:RankingTargetMutation|null,operatorId:string,operation:string){
  if(!context)return null
  const after=(await readCurrentRankingTargets(tx,context.campaignId)).targets
  return rankingTargetImpact(context,after,operatorId,operation)
}
