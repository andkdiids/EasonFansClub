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
