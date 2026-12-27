import type { PharmacyRankingSnapshot } from '@/lib/pharmacy-ranking-core'

type PrizeMembership = {
  id:string; type:string; badgeId:string|null; enabled:boolean; weight:number; hidden:boolean; limited:boolean; createdAt:Date; updatedAt:Date
}
type PrizeChangeAudit={targetType:string|null;targetId:string|null;createdAt:Date;metadata:unknown}

function object(value:unknown):Record<string,unknown>|null{
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null
}

/** Conservative historical target proof, before any recovery modifies statistics.
 * Creation after the formal start, an unidentified update, a changed enable bit,
 * or an award not in the candidate set invalidates the whole membership proof.
 * A public historic target list is never manufactured from a mutable current pool. */
export function proveHistoricalPharmacyTargets(input:{
  campaignId:string; startAt:Date|null; firstDrawAt:Date; prizes:readonly PrizeMembership[]
  postStartPrizeAudits:readonly PrizeChangeAudit[]; observedBadgeIds:readonly string[]
}):{snapshot:PharmacyRankingSnapshot;reason:string}{
  const incomplete=(reason:string)=>({snapshot:{evidence:'HISTORICAL_INCOMPLETE' as const,targets:[]},reason})
  if(!input.startAt||input.startAt>input.firstDrawAt)return incomplete('UNKNOWN_START')
  const byId=new Map(input.prizes.map(p=>[p.id,p]))
  if(byId.size!==input.prizes.length||input.prizes.some(p=>p.createdAt>input.startAt!)) return incomplete('POST_START_CREATION')
  const auditByPrize=new Map<string,Date[]>()
  for(const event of input.postStartPrizeAudits){
    if(event.createdAt<input.startAt)continue
    const metadata=object(event.metadata)
    if(event.targetType!=='PHARMACY_CAMPAIGN'||event.targetId!==input.campaignId||!metadata||!Array.isArray(metadata.changes)||metadata.changes.length===0)
      return incomplete('UNPROVEN_PRIZE_EDIT')
    for(const raw of metadata.changes){
      const change=object(raw)
      if(!change||typeof change.id!=='string'||typeof change.previouslyEnabled!=='boolean'||
         typeof change.units!=='number'||!Number.isSafeInteger(change.units)||change.units<0||!byId.has(change.id)||
         change.previouslyEnabled!==(change.units>0))return incomplete('MEMBERSHIP_CHANGE')
      const dates=auditByPrize.get(change.id)??[]
      dates.push(event.createdAt);auditByPrize.set(change.id,dates)
    }
  }
  for(const prize of input.prizes){
    if(prize.updatedAt<=input.startAt)continue
    // Existing probability writer saves update then an audit record in one transaction.
    // Require a matching reviewed event within the transaction's bounded time window.
    if(!(auditByPrize.get(prize.id)??[]).some(at=>at>=prize.updatedAt&&at.getTime()-prize.updatedAt.getTime()<=30_000))
      return incomplete('UNEXPLAINED_PRIZE_UPDATE')
  }
  const rows=input.prizes.filter(p=>p.enabled&&p.type==='BADGE')
  if(rows.some(p=>!p.badgeId||p.weight<=0))return incomplete('INVALID_TARGET')
  const ids=new Set(rows.map(p=>p.badgeId!))
  if(ids.size!==rows.length||input.observedBadgeIds.some(id=>!ids.has(id)))return incomplete('OBSERVED_TARGET_MISMATCH')
  return {snapshot:{evidence:'VERIFIED',targets:rows.map(p=>({badgeId:p.badgeId!,hidden:p.hidden,limited:p.limited})).sort((a,b)=>a.badgeId.localeCompare(b.badgeId))},reason:'UNCHANGED_MEMBERSHIP'}
}
