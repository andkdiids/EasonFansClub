import {Prisma} from '@prisma/client'
import type {PharmacyRankingKind} from './pharmacy-ranking-core'

/** V2 policy: only an actual pre-ordering legacy prefix can use the actual-count
 * fallback. A proven frozen target set can prove completion without proving its
 * ordinal. Never assign an invented completionOrdinal or leak target identifiers. */
export const legacyActualEvidence=Prisma.sql`p.evidence='HISTORICAL_INCOMPLETE' AND EXISTS (SELECT 1 FROM PharmacyDraw d WHERE d.userId=p.userId AND d.campaignId=p.campaignId AND d.voidedAt IS NULL AND d.rankingOrdinal IS NULL)`
export const verifiedCollection=Prisma.sql`rp.targetEvidence='VERIFIED' AND JSON_LENGTH(rp.targets)>0 AND p.collected=JSON_LENGTH(rp.targets)`
export function effectiveScore(kind:PharmacyRankingKind){
 const exact=kind==='FORTUNE'?Prisma.sql`p.fortuneScore`:Prisma.sql`p.blackScore`
 return Prisma.sql`CASE WHEN p.evidence='VERIFIED' THEN ${exact}
 WHEN ${legacyActualEvidence} ${kind==='FORTUNE'?Prisma.sql`AND ${verifiedCollection}`:Prisma.empty} THEN p.actualDraws ELSE NULL END`
}
export function effectivePeriodRows(kind:PharmacyRankingKind,campaignId:string|null,sealedOnly=false){
 const score=effectiveScore(kind),dir=kind==='FORTUNE'?Prisma.sql`ASC`:Prisma.sql`DESC`
 return Prisma.sql`SELECT eligible.*,RANK() OVER(PARTITION BY eligible.campaignId ORDER BY eligible.score ${dir}) AS finalRank
 FROM (SELECT p.campaignId,p.userId,${score} score,p.collected,
 CASE WHEN p.evidence='VERIFIED' THEN p.completionOrdinal IS NOT NULL WHEN rp.targetEvidence='VERIFIED' THEN ${verifiedCollection} ELSE NULL END complete,
 p.evidence<>'VERIFIED' historicalActual,COALESCE(p.completedAt,p.lastDrawAt) achievedAt,rp.pointBands
 FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId
 WHERE rp.backfillComplete=TRUE ${campaignId?Prisma.sql`AND p.campaignId=${campaignId}`:Prisma.empty} ${sealedOnly?Prisma.sql`AND rp.sealedAt IS NOT NULL`:Prisma.empty}) eligible
 WHERE eligible.score IS NOT NULL AND eligible.score>0`
}
export function effectiveHistoricalRows(kind:PharmacyRankingKind){
 return Prisma.sql`SELECT ranked.userId,ranked.campaignId,ranked.finalRank,COALESCE(MAX(bands.points),0) points FROM (${effectivePeriodRows(kind,null,true)}) ranked LEFT JOIN JSON_TABLE(ranked.pointBands,'$[*]' COLUMNS (thresholdRank INT PATH '$.through',points INT PATH '$.points')) bands ON bands.thresholdRank>=ranked.finalRank GROUP BY ranked.userId,ranked.campaignId,ranked.finalRank`
}

/** Legacy corroboration is display-only and never mutates historical settlement. */
export type HistoricalRecoveredTarget={campaignId:string;badgeIds:readonly string[]}
export function recoveredHistoricalCollectionCondition(targets:readonly HistoricalRecoveredTarget[]){
 const eligible=targets.filter(t=>t.badgeIds.length>0)
 if(!eligible.length)return Prisma.sql`FALSE`
 return Prisma.sql`(${Prisma.join(eligible.map(t=>Prisma.sql`(p.campaignId=${t.campaignId} AND JSON_CONTAINS(JSON_EXTRACT(p.state,'$.obtainedBadgeIds'),${JSON.stringify(t.badgeIds)}))`),' OR ')})`
}
export function recoveredHistoricalFortuneRows(targets:readonly HistoricalRecoveredTarget[],sealedOnly=true){
 return Prisma.sql`SELECT p.userId,p.campaignId,p.actualDraws score,TRUE historicalActual,
 RANK() OVER(PARTITION BY p.campaignId ORDER BY p.actualDraws ASC) finalRank
 FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId
 WHERE rp.targetEvidence='HISTORICAL_INCOMPLETE' AND rp.backfillComplete=TRUE
 AND ${legacyActualEvidence} AND p.actualDraws>0 AND ${recoveredHistoricalCollectionCondition(targets)}
 ${sealedOnly?Prisma.sql`AND rp.sealedAt IS NOT NULL`:Prisma.empty}`
}
/** Fortune compares completed editions first, then fewer total effective
 * draws among equal editions. Black compares effective draws descending.
 * Old settlement points remain private historical audit data, not ranking. */
export function effectiveHistoricalTotals(kind:PharmacyRankingKind,recovered:readonly HistoricalRecoveredTarget[]=[]){
 const official=Prisma.sql`SELECT userId,campaignId,score,historicalActual,finalRank FROM (${effectivePeriodRows(kind,null,true)}) official`
 const own=kind==='FORTUNE'&&recovered.length?Prisma.sql`${official} UNION ALL ${recoveredHistoricalFortuneRows(recovered)}`:official
 const order=kind==='FORTUNE'?Prisma.sql`totals.listed DESC,totals.validDraws ASC`:Prisma.sql`totals.validDraws DESC`
 return Prisma.sql`SELECT totals.userId,0 points,RANK() OVER(ORDER BY ${order}) AS \`rank\`,totals.listed,totals.bestRank,totals.validDraws,totals.historicalActualPeriods,COALESCE(participation.participated,0) participated
 FROM (SELECT userId,SUM(score) validDraws,SUM(historicalActual) historicalActualPeriods,COUNT(*) listed,MIN(finalRank) bestRank FROM (${own}) entries GROUP BY userId) totals
 LEFT JOIN (SELECT p.userId,COUNT(*) participated FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId WHERE rp.sealedAt IS NOT NULL AND p.actualDraws>0 GROUP BY p.userId) participation ON participation.userId=totals.userId`
}

/** Collection-first reference: actual distinct awards are evidence of progress,
 * not proof of an unknown historical target set. One-draw participants keep
 * their private reference position but are not used to fill public fallback. */
function referenceCandidates(campaignId:string|null,sealedOnly:boolean){
 return Prisma.sql`SELECT cohort.*,MAX(CASE WHEN cohort.actualDraws>1 THEN cohort.collectionProof ELSE -1 END) OVER(PARTITION BY campaignId) bestProof
 FROM (SELECT p.campaignId,p.userId,p.actualDraws,COALESCE(p.completionOrdinal,p.actualDraws) score,p.collected,
 CASE WHEN rp.targetEvidence='VERIFIED' THEN ${verifiedCollection} ELSE NULL END complete,
 CASE WHEN ${verifiedCollection} THEN 1000000 WHEN rp.targetEvidence='VERIFIED' THEN p.collected ELSE COALESCE(JSON_LENGTH(p.state,'$.obtainedBadgeIds'),0) END collectionProof,
 p.evidence='HISTORICAL_INCOMPLETE' historicalActual,p.lastDrawAt achievedAt
 FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId
 WHERE rp.backfillComplete=TRUE AND p.actualDraws>0 ${campaignId?Prisma.sql`AND p.campaignId=${campaignId}`:Prisma.empty} ${sealedOnly?Prisma.sql`AND rp.sealedAt IS NOT NULL`:Prisma.empty}) cohort`
}
export function referencePeriodRows(campaignId:string,kind:PharmacyRankingKind,publicOnly=true){
 const order=kind==='BLACK'?Prisma.sql`score DESC`:Prisma.sql`score ASC`
 return Prisma.sql`SELECT ranked.* FROM (
 SELECT eligible.*,RANK() OVER(ORDER BY (actualDraws>1) DESC,collectionProof DESC,${order}) finalRank
 FROM (${referenceCandidates(campaignId,false)}) eligible) ranked
 ${publicOnly?Prisma.sql`WHERE actualDraws>1 AND collectionProof=bestProof`:Prisma.empty}`
}
export function referenceHistoryRows(kind:PharmacyRankingKind,sealedOnly:boolean,publicOnly=true){
 const order=kind==='BLACK'?Prisma.sql`validDraws DESC`:Prisma.sql`validDraws ASC`
 return Prisma.sql`SELECT ranked.* FROM (
 SELECT a.userId,a.validDraws,a.historicalActualPeriods,a.participated,0 points,0 listed,NULL bestRank,a.qualifying,
 RANK() OVER(ORDER BY a.qualifying DESC,a.proof DESC,${order}) AS \`rank\`
 FROM (SELECT userId,SUM(score) validDraws,SUM(historicalActual) historicalActualPeriods,COUNT(*) participated,
 SUM(actualDraws>1 AND collectionProof=bestProof) qualifying,SUM(collectionProof) proof
 FROM (${referenceCandidates(null,sealedOnly)}) candidates GROUP BY userId) a) ranked
 ${publicOnly?Prisma.sql`WHERE qualifying>0`:Prisma.empty}`
}
