import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { DEFAULT_PHARMACY_RANK_POINTS, validatePharmacyRankingPoints, type PharmacyRankingPointBand, type PharmacyRankingKind } from '@/lib/pharmacy-ranking-core'

const SETTLEMENT_GRACE_MS = 60_000
const MAX_DB_INT = 2_147_483_647

export function readPharmacyRankingPointBands(raw: Prisma.JsonValue): PharmacyRankingPointBand[] {
  if (!Array.isArray(raw)) throw new Error('RANKING_INVALID_POINTS')
  return validatePharmacyRankingPoints(raw.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.through !== 'number' || typeof value.points !== 'number' ||
      value.through > MAX_DB_INT || value.points > MAX_DB_INT) throw new Error('RANKING_INVALID_POINTS')
    return { through: value.through, points: value.points }
  }))
}

/** Only a policy published before the period start can be captured for that period. */
export async function readPharmacyRankingRule(tx: Prisma.TransactionClient, boundary: Date) {
  const configured = await tx.pharmacyRankingPointPolicy.findFirst({
    where: { effectiveAt: { lte: boundary }, createdAt: { lte: boundary } },
    orderBy: [{ effectiveAt: 'desc' }, { version: 'desc' }],
  })
  return configured ? { ruleVersion: configured.version, pointBands: readPharmacyRankingPointBands(configured.pointBands) }
    : { ruleVersion: 1, pointBands: DEFAULT_PHARMACY_RANK_POINTS.map(band => ({...band})) }
}

export function pharmacyRankingSettlementCutoff(campaign: { status: string; endsAt: Date | null; updatedAt: Date }, now: Date) {
  if (campaign.status === 'DRAFT') return null
  const effectiveEnd = campaign.status === 'ENDED'
    ? new Date(Math.min(campaign.endsAt?.getTime() ?? Infinity, campaign.updatedAt.getTime())) : campaign.endsAt
  if (!effectiveEnd || now.getTime() - effectiveEnd.getTime() < SETTLEMENT_GRACE_MS) return null
  return effectiveEnd
}

export async function writeFinalBoard(tx: Prisma.TransactionClient, input: { campaignId: string; kind: PharmacyRankingKind; bands: PharmacyRankingPointBand[]; settledAt: Date; ruleVersion: number }) {
  const score = input.kind === 'FORTUNE' ? Prisma.sql`fortuneScore` : Prisma.sql`blackScore`
  const direction = input.kind === 'FORTUNE' ? Prisma.sql`ASC` : Prisma.sql`DESC`
  const bandCases = Prisma.join(input.bands.map(band => Prisma.sql`WHEN ranked.finalRank <= ${band.through} THEN ${band.points}`), ' ')
  return tx.$executeRaw(Prisma.sql`
    INSERT INTO PharmacyRankingSettlement (campaignId,kind,userId,score,\`rank\`,points,collected,complete,achievedAt,settledAt,ruleVersion)
    SELECT ${input.campaignId},${input.kind},ranked.userId,ranked.score,ranked.finalRank,
      CASE ${bandCases} ELSE 0 END,ranked.collected,ranked.complete,ranked.achievedAt,${input.settledAt},${input.ruleVersion}
    FROM (
      SELECT userId,${score} AS score,RANK() OVER (ORDER BY ${score} ${direction}) AS finalRank,
        collected,completionOrdinal IS NOT NULL AS complete,COALESCE(completedAt,lastDrawAt) AS achievedAt
      FROM PharmacyRankingUserPeriod
      WHERE campaignId=${input.campaignId} AND evidence='VERIFIED' AND ${score} IS NOT NULL AND ${score}>0
    ) ranked
  `)
}

/** Finished campaigns only. Sealing and both boards are one transaction, not separate point grants.
 * The source uses the same campaign lock; wait longer than its transaction budget and never seal with pending results.
 * An already sealed period cannot acquire new draw results through the ranking-aware draw path. */
export async function settlePharmacyRankingPeriod(campaignId: string, now = new Date()) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM PharmacyCampaign WHERE id=${campaignId} FOR UPDATE`
    const campaign = await tx.pharmacyCampaign.findUnique({where:{id:campaignId},select:{status:true,endsAt:true,updatedAt:true}})
    if (!campaign) return 'MISSING' as const
    const period = await tx.pharmacyRankingPeriod.findUnique({where:{campaignId}})
    if (!period) return 'WAITING_PERIOD' as const
    if (period.sealedAt) return 'SEALED' as const
    const effectiveEnd = pharmacyRankingSettlementCutoff(campaign,now)
    if (!effectiveEnd) return 'NOT_ENDED' as const
    if (!period.backfillComplete) return 'WAITING_HISTORY' as const
    if (await tx.pharmacyRankingDrawBatch.count({where:{campaignId,processedAt:null}})) return 'WAITING_EVENTS' as const
    // Compare each participant's counts and actual debit totals with authoritative committed draw rows.
    const [mismatch] = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) n FROM (
        SELECT userId, COUNT(*) qty, SUM(drawCost) paid FROM PharmacyDraw WHERE campaignId=${campaignId} GROUP BY userId
      ) source LEFT JOIN PharmacyRankingUserPeriod projection ON projection.campaignId=${campaignId} AND projection.userId=source.userId
      WHERE projection.userId IS NULL OR projection.actualDraws<>source.qty OR projection.cost<>source.paid
    `
    const [source] = await tx.$queryRaw<{ n: bigint }[]>`SELECT COUNT(DISTINCT userId) n FROM PharmacyDraw WHERE campaignId=${campaignId}`
    const projected = await tx.pharmacyRankingUserPeriod.count({where:{campaignId}})
    if (mismatch?.n!==BigInt(0) || source?.n!==BigInt(projected)) return 'WAITING_RECONCILIATION' as const
    const [invalid] = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) n FROM PharmacyRankingUserPeriod WHERE campaignId=${campaignId} AND (
        actualDraws<=0 OR lastDrawAt IS NULL OR (completionOrdinal IS NOT NULL AND (completionOrdinal<=0 OR completionOrdinal>actualDraws OR completedAt IS NULL))
        OR (evidence='VERIFIED' AND ((blackScore IS NULL OR blackScore<>COALESCE(completionOrdinal,actualDraws)) OR NOT (fortuneScore <=> completionOrdinal)))
        OR (evidence<>'VERIFIED' AND (fortuneScore IS NOT NULL OR blackScore IS NOT NULL))
      )
    `
    if(invalid?.n!==BigInt(0)) return 'WAITING_RECONCILIATION' as const
    if(await tx.pharmacyRankingSettlement.count({where:{campaignId}})) throw new Error('RANKING_PARTIAL_SETTLEMENT')
    const bands = readPharmacyRankingPointBands(period.pointBands)
    for(const kind of ['FORTUNE','BLACK'] as const) await writeFinalBoard(tx,{campaignId,kind,bands,settledAt:now,ruleVersion:period.ruleVersion})
    await tx.pharmacyRankingPeriod.update({where:{campaignId},data:{sealedAt:now,endsAt:effectiveEnd}})
    return 'SETTLED' as const
  },{maxWait:3_000,timeout:15_000})
}
