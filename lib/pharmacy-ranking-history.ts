import { applyPharmacyRankingBatch, emptyPharmacyRankingState, type PharmacyRankingSnapshot, type PharmacyRankingState } from '@/lib/pharmacy-ranking-core'

/** Actual committed result rows, already restricted to one user and campaign.
 * Do not treat pre-lock drawAt or random IDs as proof of inter-batch commit order. */
export type HistoricalPharmacyDraw = {
  id: string; idempotencyKey: string; drawAt: Date; drawCost: number; badgeId: string | null
  prizeType: string; isDuplicate: boolean; balanceBefore: number; balanceAfter: number
}

export function historicalDrawBatches(rows: readonly HistoricalPharmacyDraw[]) {
  const ids = new Set<string>(), keys = new Set<string>()
  const groups = new Map<number, HistoricalPharmacyDraw[]>()
  for (const row of rows) {
    const timestamp = row.drawAt.getTime()
    if (!row.id || !row.idempotencyKey || ids.has(row.id) || keys.has(row.idempotencyKey) || !Number.isFinite(timestamp) ||
      !Number.isSafeInteger(row.drawCost) || row.drawCost < 0 ||
      (row.prizeType === 'BADGE' && !row.badgeId) ||
      !['BADGE','POINTS'].includes(row.prizeType)) throw new Error('RANKING_HISTORICAL_INVALID_ROW')
    ids.add(row.id); keys.add(row.idempotencyKey)
    const group = groups.get(timestamp) ?? []
    group.push(row); groups.set(timestamp,group)
  }
  return [...groups.entries()].sort((a,b)=>a[0]-b[0]).map(([,group]) => {
    if (![1,5,10].includes(group.length)) throw new Error('RANKING_HISTORICAL_BATCH_SHAPE')
    const byKey = new Map(group.map(row => [row.idempotencyKey,row]))
    const candidates = group.filter(row => Array.from({length:group.length},(_,i)=>i===0?row.idempotencyKey:row.idempotencyKey+':'+i).every(key=>byKey.has(key)))
    if (candidates.length!==1) throw new Error('RANKING_HISTORICAL_BATCH_KEY')
    const base=candidates[0].idempotencyKey
    const ordered=Array.from({length:group.length},(_,i)=>byKey.get(i===0?base:base+':'+i)!)
    for(let i=1;i<ordered.length;i++) if(ordered[i-1].balanceAfter!==ordered[i].balanceBefore) throw new Error('RANKING_HISTORICAL_BATCH_BALANCE')
    return ordered
  })
}

export type HistoricalRecoveryResult = { state: PharmacyRankingState; orderEvidence: 'SINGLE_BATCH' | 'INCOMPLETE_COLLECTION' | 'AMBIGUOUS_COMPLETION' | 'UNKNOWN_TARGETS' }

/** Legacy cross-operation chronological sorting is for deterministic aggregation only.
 * A single real batch or a provably unfinished collection yields an exact score.
 * If a verified target set was already complete after multiple unordered operations,
 * totals and obtained IDs are real but the first-completion rank is deliberately withheld.
 * Later captured events can safely complete a previously unfinished collection. */
export function recoverLegacyPharmacyUser(rows: readonly HistoricalPharmacyDraw[], snapshot: PharmacyRankingSnapshot): HistoricalRecoveryResult {
  const batches=historicalDrawBatches(rows)
  const acquired=new Set(rows.filter(row=>row.prizeType==='BADGE').map(row=>row.badgeId))
  const complete=snapshot.targets.length>0 && snapshot.targets.every(target=>acquired.has(target.badgeId))
  const orderEvidence = snapshot.evidence!=='VERIFIED'?'UNKNOWN_TARGETS':
    batches.length<=1?'SINGLE_BATCH':!complete?'INCOMPLETE_COLLECTION':'AMBIGUOUS_COMPLETION'
  const verified=orderEvidence==='SINGLE_BATCH'||orderEvidence==='INCOMPLETE_COLLECTION'
  let state=emptyPharmacyRankingState(verified?'VERIFIED':'HISTORICAL_INCOMPLETE')
  for(const batch of batches){
    const base=state.actualDraws+1
    state=applyPharmacyRankingBatch(state,snapshot,batch.map((row,index)=>({
      id:row.id,ordinal:base+index,drawAt:row.drawAt.toISOString(),cost:row.drawCost,
      badgeId:row.prizeType==='BADGE'?row.badgeId:null,duplicateReward:row.prizeType==='BADGE'&&row.isDuplicate,
    })))
  }
  return {state,orderEvidence}
}

// Earlier production writers set drawAt/createdAt before the locked transaction
// (30s timeout, at most 12s admission wait). Use a conservative two-minute
// separation; within overlapping windows never trust timestamps or random IDs.
export const ACTIVE_LEGACY_ORDER_WINDOW_MS=120_000
export type LegacyDebitCluster={batches:HistoricalPharmacyDraw[][];from:Date;to:Date}
export function legacyDebitClusters(rows:readonly HistoricalPharmacyDraw[]):LegacyDebitCluster[]|null{
 const groups:HistoricalPharmacyDraw[][][]=[]
 for(const batch of historicalDrawBatches(rows)){
  const group=groups.at(-1),previous=group?.at(-1)
  if(!group||!previous||batch[0].drawAt.getTime()-previous[0].drawAt.getTime()>ACTIVE_LEGACY_ORDER_WINDOW_MS)groups.push([batch])
  else group.push(batch)
 }
 const clusters:LegacyDebitCluster[]=[]
 for(const group of groups){
  // Only a strictly decreasing, contiguous debit chain can disambiguate
  // overlapping requests. Free draws, net credits and other mutations are
  // deliberately not interpreted as order evidence.
  if(group.some(batch=>batch.some(row=>row.prizeType!=='BADGE'||row.drawCost<=0||row.balanceBefore-row.balanceAfter!==row.drawCost||row.balanceAfter<0)))return null
  const ordered=[...group].sort((a,b)=>b[0].balanceBefore-a[0].balanceBefore)
  if(ordered.some((batch,i)=>i>0&&ordered[i-1].at(-1)!.balanceAfter!==batch[0].balanceBefore))return null
  clusters.push({batches:ordered,from:new Date(group[0][0].drawAt.getTime()-ACTIVE_LEGACY_ORDER_WINDOW_MS),
   to:new Date(group.at(-1)![0].drawAt.getTime()+ACTIVE_LEGACY_ORDER_WINDOW_MS)})
 }
 return clusters
}

/** Only the caller's verified, exclusive ledger windows authorize this replay.
 * Unlike the legacy display fallback, the ordered committed results can lock
 * the first-completion ordinal. The immutable target snapshot is still required. */
export function replayProvenLegacyPharmacyClusters(clusters:readonly LegacyDebitCluster[],snapshot:PharmacyRankingSnapshot){
 if(snapshot.evidence!=='VERIFIED'||!snapshot.targets.length)throw Error('RANKING_ACTIVE_ORDER_UNPROVEN')
 let state=emptyPharmacyRankingState('VERIFIED')
 for(const {batches} of clusters)for(const batch of batches){
  const base=state.actualDraws+1
  state=applyPharmacyRankingBatch(state,snapshot,batch.map((row,index)=>({
   id:row.id,ordinal:base+index,drawAt:row.drawAt.toISOString(),cost:row.drawCost,
   badgeId:row.badgeId,duplicateReward:row.isDuplicate,
  })))
 }
 return state
}
