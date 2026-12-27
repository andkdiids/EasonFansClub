import {Prisma} from '@prisma/client'
import type {PharmacyRankingKind} from './pharmacy-ranking-core'

/** V2 policy: only an actual pre-ordering legacy prefix can use the actual-count
 * fallback. A proven frozen target set can prove completion without proving its
 * ordinal. Never assign an invented completionOrdinal or leak target identifiers. */
export const legacyActualEvidence=Prisma.sql`p.evidence='HISTORICAL_INCOMPLETE' AND EXISTS (SELECT 1 FROM PharmacyDraw d WHERE d.userId=p.userId AND d.campaignId=p.campaignId AND d.rankingOrdinal IS NULL)`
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
/** Effective attempts are the sum of BLACK scores across completed periods,
 * even on Fortune total. Exact post-completion draws are excluded, and legacy
 * totals are identified independently of the league's points/eligibility. */
export function effectiveHistoricalTotals(kind:PharmacyRankingKind){
 const own=effectiveHistoricalRows(kind),all=effectivePeriodRows('BLACK',null,true)
 return Prisma.sql`SELECT totals.userId,totals.points,RANK() OVER(ORDER BY totals.points DESC) AS \`rank\`,totals.listed,totals.bestRank,COALESCE(attempts.validDraws,0) validDraws,COALESCE(attempts.historicalActualPeriods,0) historicalActualPeriods,COALESCE(participation.participated,0) participated
 FROM (SELECT userId,SUM(points) points,COUNT(*) listed,MIN(finalRank) bestRank FROM (${own}) r GROUP BY userId) totals
 LEFT JOIN (SELECT userId,SUM(score) validDraws,SUM(historicalActual) historicalActualPeriods FROM (${all}) a GROUP BY userId) attempts ON attempts.userId=totals.userId
 LEFT JOIN (SELECT p.userId,COUNT(*) participated FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId WHERE rp.sealedAt IS NOT NULL GROUP BY p.userId) participation ON participation.userId=totals.userId`
}

/** Non-official reference ranks only, never points or a completion claim.
 * Every real participant may see a reference position until qualifying. */
export function referencePeriodRows(campaignId:string,kind:PharmacyRankingKind){
 const order=kind==='BLACK'?Prisma.sql`eligible.score DESC`:Prisma.sql`eligible.score ASC`
 return Prisma.sql`SELECT eligible.*,RANK() OVER(ORDER BY ${order}) finalRank FROM (
 SELECT p.userId,p.actualDraws score,p.collected,
 CASE WHEN rp.targetEvidence='VERIFIED' THEN ${verifiedCollection} ELSE NULL END complete,
 p.evidence='HISTORICAL_INCOMPLETE' historicalActual,p.lastDrawAt achievedAt
 FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId
 WHERE p.campaignId=${campaignId} AND rp.backfillComplete=TRUE AND p.actualDraws>0) eligible`
}
/** No sealed Fortune points are invented; reference position is based on the
 * real effective counts across the same sealed periods, or actual active
 * participants if no period has ever settled. */
export function referenceHistoryRows(kind:PharmacyRankingKind,sealedOnly:boolean){
 const order=kind==='BLACK'?Prisma.sql`a.validDraws DESC`:Prisma.sql`a.validDraws ASC`
 return Prisma.sql`SELECT a.userId,a.validDraws,a.historicalActualPeriods,a.participated,0 points,0 listed,NULL bestRank,RANK() OVER(ORDER BY ${order}) AS \`rank\`
 FROM (SELECT p.userId,SUM(COALESCE(p.completionOrdinal,p.actualDraws)) validDraws,SUM(p.evidence='HISTORICAL_INCOMPLETE') historicalActualPeriods,COUNT(*) participated
 FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId WHERE rp.backfillComplete=TRUE AND p.actualDraws>0 ${sealedOnly?Prisma.sql`AND rp.sealedAt IS NOT NULL`:Prisma.empty} GROUP BY p.userId) a`
}

