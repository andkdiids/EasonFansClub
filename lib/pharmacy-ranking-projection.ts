import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { readPharmacyRankingRule } from '@/lib/pharmacy-ranking-settlement'
import { applyPharmacyRankingBatch, emptyPharmacyRankingState, pharmacyRankingScore,
  type PharmacyRankingSnapshot, type PharmacyRankingState, type PharmacyRankingTarget, type PharmacyRankingEvidence } from '@/lib/pharmacy-ranking-core'

type Db = Prisma.TransactionClient
export type CampaignSnapshotSource = { id: string; title: string; visualUrl: string | null; startsAt: Date | null; endsAt: Date | null; createdAt?: Date }
type PrizeSnapshotSource = { type: string; badgeId: string | null; isHidden: boolean; Badge: { visibility: string; serialEdition: { enabled: boolean; kind: string } | null } | null }

export function targetsFromEnabledPool(prizes: readonly PrizeSnapshotSource[]): PharmacyRankingTarget[] {
  const targets = new Map<string, PharmacyRankingTarget>()
  for (const prize of prizes) {
    if (prize.type !== 'BADGE' || !prize.badgeId || !prize.Badge) continue
    const hidden = prize.isHidden || prize.Badge.visibility !== 'PUBLIC'
    const limited = prize.Badge.serialEdition?.enabled === true && prize.Badge.serialEdition.kind === 'LIMITED'
    const prior = targets.get(prize.badgeId)
    targets.set(prize.badgeId, { badgeId: prize.badgeId, hidden: hidden || Boolean(prior?.hidden), limited: limited || Boolean(prior?.limited) })
  }
  return [...targets.values()].sort((a,b) => a.badgeId.localeCompare(b.badgeId))
}

/** Locking read of current formal targets under the existing campaign lock. Do not filter limited inventory exhaustion. */
export async function readCurrentRankingTargets(tx: Db, campaignId: string) {
  const rows = await tx.$queryRaw<{type:string;badgeId:string|null;isHidden:boolean;weight:number;visibility:string|null;serialEnabled:boolean|null;serialKind:string|null}[]>`SELECT p.type,p.badgeId,p.isHidden,p.weight,b.visibility,s.enabled AS serialEnabled,s.kind AS serialKind FROM PharmacyPrize p LEFT JOIN Badge b ON b.id=p.badgeId LEFT JOIN BadgeSerialEdition s ON s.badgeId=b.id WHERE p.campaignId=${campaignId} AND p.enabled=TRUE FOR UPDATE`
  const valid = rows.length > 0 && rows.every(row => row.weight>0 && (row.type==='BADGE' ? row.badgeId && row.visibility : row.type==='POINTS'))
  const targets=targetsFromEnabledPool(rows.map(row=>({type:row.type,badgeId:row.badgeId,isHidden:Boolean(row.isHidden),Badge:row.visibility?{visibility:row.visibility,serialEdition:row.serialKind?{enabled:Boolean(row.serialEnabled),kind:row.serialKind}:null}:null})))
  return {valid,targets}
}

/** Caller holds campaign row lock; never derives a historical snapshot from a modified current pool.
 * If old draws exist, only the separately audited backfill may supply the snapshot.
 * Attempted first draw rolls this insert back with the original transaction. */
export async function captureNewPharmacyRankingPeriod(tx: Db, campaign: CampaignSnapshotSource, activationBoundary?:Date) {
  // MySQL repeatable-read may already have opened a snapshot on the idempotency lookup.
  // Even after the campaign row lock, ordinary reads can miss the preceding committed draw.
  // Current locking reads under the existing campaign lock serialize first-period creation.
  const present = await tx.$queryRaw<{ campaignId: string; sealedAt: Date|null }[]>`SELECT \`campaignId\`, \`sealedAt\` FROM \`PharmacyRankingPeriod\` WHERE \`campaignId\` = ${campaign.id} FOR UPDATE`
  if (present.length) return present[0].sealedAt ? 'SEALED' as const : 'PRESENT' as const
  const prior = await tx.$queryRaw<{ id: string }[]>`SELECT \`id\` FROM \`PharmacyDraw\` WHERE \`campaignId\` = ${campaign.id} LIMIT 1 FOR UPDATE`
  if (prior.length) return 'LEGACY' as const
  const current = await readCurrentRankingTargets(tx,campaign.id)
  if(!current.valid)return 'INVALID_POOL' as const
  const boundary=campaign.startsAt??activationBoundary??campaign.createdAt??new Date()
  const rule = await readPharmacyRankingRule(tx,boundary)
  await tx.pharmacyRankingPeriod.create({ data: {
    campaignId: campaign.id, title: campaign.title, coverUrl: campaign.visualUrl, startsAt: boundary, endsAt: campaign.endsAt,
    targetEvidence: 'VERIFIED', targets: current.targets as Prisma.InputJsonValue, ruleVersion: rule.ruleVersion,
    pointBands: rule.pointBands, backfillComplete: true,
  } })
  return 'CREATED' as const
}

function isEvidence(value: unknown): value is PharmacyRankingEvidence { return value === 'VERIFIED' || value === 'HISTORICAL_INCOMPLETE' }
export function readPharmacyRankingSnapshot(period: { targetEvidence: string; targets: Prisma.JsonValue }): PharmacyRankingSnapshot {
  if (!isEvidence(period.targetEvidence) || !Array.isArray(period.targets)) throw new Error('RANKING_INVALID_SNAPSHOT')
  const targets: PharmacyRankingTarget[] = period.targets.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.badgeId !== 'string' || !row.badgeId ||
      typeof row.hidden !== 'boolean' || typeof row.limited !== 'boolean') throw new Error('RANKING_INVALID_SNAPSHOT')
    return { badgeId: row.badgeId, hidden: row.hidden, limited: row.limited }
  })
  if (new Set(targets.map(x => x.badgeId)).size !== targets.length) throw new Error('RANKING_INVALID_SNAPSHOT')
  return { evidence: period.targetEvidence, targets }
}

const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const date = (value: unknown): value is string | null => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)))
const stringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(x => typeof x === 'string' && x.length > 0) && new Set(value).size === value.length

export function readPharmacyRankingState(raw: Prisma.JsonValue): PharmacyRankingState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isEvidence(raw.evidence) ||
    !count(raw.actualDraws) || !count(raw.cost) || !count(raw.freeDraws) || !count(raw.singles) || !count(raw.fives) || !count(raw.tens) ||
    !count(raw.duplicateRewardDraws) || !count(raw.repeatedBadgeDraws) || !stringArray(raw.obtainedBadgeIds) || !stringArray(raw.obtainedTargetIds) ||
    !date(raw.firstDrawAt) || !date(raw.lastDrawAt) || !date(raw.completedAt) ||
    !(raw.completionOrdinal === null || (count(raw.completionOrdinal) && raw.completionOrdinal >= 1 && raw.completionOrdinal <= raw.actualDraws)) ||
    (raw.completionOrdinal === null) !== (raw.completedAt === null) ||
    (raw.completionOrdinal !== null && raw.evidence !== 'VERIFIED') ||
    raw.singles + 5*raw.fives + 10*raw.tens !== raw.actualDraws || raw.freeDraws > raw.actualDraws || raw.duplicateRewardDraws > raw.actualDraws ||
    raw.repeatedBadgeDraws > raw.actualDraws || raw.obtainedBadgeIds.length > raw.actualDraws ||
    raw.obtainedTargetIds.some(id => !(raw.obtainedBadgeIds as string[]).includes(id))) throw new Error('RANKING_INVALID_STATE')
  return raw as unknown as PharmacyRankingState
}

export function rankingProjectionFields(state: PharmacyRankingState) {
  return { state: {...state, obtainedBadgeIds: [...state.obtainedBadgeIds], obtainedTargetIds: [...state.obtainedTargetIds]} as Prisma.InputJsonValue,
    evidence: state.evidence, actualDraws: state.actualDraws, cost: BigInt(state.cost), collected: state.obtainedTargetIds.length,
    completionOrdinal: state.completionOrdinal, completedAt: state.completedAt ? new Date(state.completedAt) : null,
    firstDrawAt: state.firstDrawAt ? new Date(state.firstDrawAt) : null, lastDrawAt: state.lastDrawAt ? new Date(state.lastDrawAt) : null,
    fortuneScore: pharmacyRankingScore(state, 'FORTUNE'), blackScore: pharmacyRankingScore(state, 'BLACK') }
}

/** Idempotent, exactly ordered single event; never calls a draw, point or badge mutation.
 * Scope locks follow the source writer's user -> campaign order to avoid lock inversion.
 * Gaps, unverified history or a not-yet-audited legacy period stay pending, not guessed. */
export async function projectPharmacyRankingBatch(batchId: string) {
  const hint = await prisma.pharmacyRankingDrawBatch.findUnique({ where: { id: batchId }, select: { userId:true,campaignId:true } })
  if (!hint) return 'MISSING' as const
  return prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM User WHERE id = ${hint.userId} FOR UPDATE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM PharmacyCampaign WHERE id = ${hint.campaignId} FOR UPDATE`)
    const batch = await tx.pharmacyRankingDrawBatch.findUnique({ where: { id: batchId } })
    if (!batch) return 'MISSING' as const
    if (batch.voidedAt) return 'VOIDED' as const
    if (batch.processedAt) return 'PROCESSED' as const
    const period = await tx.pharmacyRankingPeriod.findUnique({ where: { campaignId: batch.campaignId } })
    if (!period?.backfillComplete || period.sealedAt) return 'WAITING_PERIOD' as const
    const snapshot = readPharmacyRankingSnapshot(period)
    const existing = await tx.pharmacyRankingUserPeriod.findUnique({ where: { campaignId_userId: { campaignId: batch.campaignId,userId: batch.userId } } })
    const previous = existing ? readPharmacyRankingState(existing.state) : emptyPharmacyRankingState(snapshot.evidence)
    if (previous.actualDraws + 1 !== batch.firstOrdinal) return 'WAITING_ORDER' as const
    if (!stringArray(batch.drawIds) || batch.drawIds.length !== batch.drawCount || ![1,5,10].includes(batch.drawCount)) throw new Error('RANKING_INVALID_BATCH')
    const ids = batch.drawIds
    const draws = await tx.pharmacyDraw.findMany({ where: { voidedAt: null, id: { in: ids }, userId: batch.userId, campaignId: batch.campaignId },
      select: { id:true,rankingOrdinal:true,drawCost:true,badgeId:true,prizeType:true,isDuplicate:true,drawAt:true } })
    if (draws.length !== ids.length) throw new Error('RANKING_SOURCE_MISSING')
    const byId = new Map(draws.map(row => [row.id,row]))
    const ordered = ids.map((id,index) => {
      const draw = byId.get(id)
      if (!draw || draw.rankingOrdinal !== batch.firstOrdinal + index || (draw.prizeType === 'BADGE' && !draw.badgeId)) throw new Error('RANKING_SOURCE_ORDER')
      return { id, ordinal: draw.rankingOrdinal, cost: draw.drawCost, badgeId: draw.prizeType === 'BADGE' ? draw.badgeId : null,
        duplicateReward: draw.prizeType === 'BADGE' && draw.isDuplicate, drawAt: draw.drawAt.toISOString() }
    })
    const next = applyPharmacyRankingBatch(previous,snapshot,ordered)
    const fields = rankingProjectionFields(next)
    await tx.pharmacyRankingUserPeriod.upsert({
      where: { campaignId_userId: {campaignId:batch.campaignId,userId:batch.userId} },
      create: {campaignId:batch.campaignId,userId:batch.userId,...fields}, update: fields,
    })
    await tx.pharmacyRankingDrawBatch.update({ where: { id: batch.id }, data: { processedAt: new Date() } })
    return 'APPLIED' as const
  }, {maxWait:3000,timeout:8000})
}
