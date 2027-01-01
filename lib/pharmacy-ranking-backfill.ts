import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { adminAuditOperations } from '@/lib/admin-audit'
import { DEFAULT_PHARMACY_RANK_POINTS } from '@/lib/pharmacy-ranking-core'
import { proveHistoricalPharmacyTargets } from '@/lib/pharmacy-ranking-history-proof'
import { recoverLegacyPharmacyUser } from '@/lib/pharmacy-ranking-history'
import { rankingProjectionFields, readPharmacyRankingSnapshot } from '@/lib/pharmacy-ranking-projection'

const MAX_USERS=25,MAX_USER_ROWS=20_000,MAX_AUDITS=10_000
type Db=Prisma.TransactionClient
const assertScope=(campaignId:string)=>{
  if(process.env.ANGEL_GIFT_RANKING_BACKFILL_ENABLED!=='1'||!campaignId.trim()||campaignId.length>191)
    throw new Error('RANKING_BACKFILL_DISABLED_OR_SCOPE')
}
async function lockCampaign(tx:Db,campaignId:string){
  const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM PharmacyCampaign WHERE id=${campaignId} FOR UPDATE`
  if(rows.length!==1)throw new Error('RANKING_PERIOD_MISSING')
}

/** Explicit audited bootstrap only. No draw, balance, grant, serial or old data writes. */
export async function initializeHistoricalPharmacyRankingPeriod(campaignId:string){
  assertScope(campaignId)
  return prisma.$transaction(async tx=>{
    await lockCampaign(tx,campaignId)
    const existing=await tx.pharmacyRankingPeriod.findUnique({where:{campaignId},select:{targetEvidence:true,backfillComplete:true}})
    if(existing)return {status:'EXISTS' as const,evidence:existing.targetEvidence,reason:'EXISTING_SNAPSHOT',backfillComplete:existing.backfillComplete}
    const campaign=await tx.pharmacyCampaign.findUniqueOrThrow({where:{id:campaignId},select:{
      id:true,title:true,visualUrl:true,startsAt:true,endsAt:true,status:true,
      PharmacyPrize:{select:{id:true,type:true,badgeId:true,enabled:true,weight:true,isHidden:true,createdAt:true,updatedAt:true,
        Badge:{select:{visibility:true,serialEdition:{select:{enabled:true,kind:true}}}}}}
    }})
    const first=await tx.pharmacyDraw.findFirst({where:{voidedAt:null,campaignId},orderBy:{drawAt:'asc'},select:{drawAt:true}})
    if(!first)return {status:'NO_HISTORY' as const,evidence:null,reason:'NO_HISTORY',backfillComplete:false}
    const observed=await tx.pharmacyDraw.groupBy({by:['badgeId','isHiddenBadge'],where:{voidedAt:null,campaignId,prizeType:'BADGE'}})
    const hidden=new Set(observed.filter(row=>row.isHiddenBadge!==false).map(row=>row.badgeId))
    const prizeIds=new Set(campaign.PharmacyPrize.map(p=>p.id))
    // The prize mutation paths record the campaign id for row edits. Retain
    // unexplained events for this campaign rather than silently accepting them.
    const allAudits=campaign.startsAt?await tx.adminAction.findMany({where:{
      operationType:adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE,createdAt:{gte:campaign.startsAt},result:'SUCCESS',
    },select:{targetId:true,targetType:true,metadata:true,createdAt:true},take:MAX_AUDITS+1,orderBy:{createdAt:'asc'}}):[]
    const audits=allAudits.filter(event=>{
      const meta=event.metadata
      const owner=meta&&typeof meta==='object'&&!Array.isArray(meta)?meta.campaignId:null
      return event.targetId===campaignId||Boolean(event.targetId&&prizeIds.has(event.targetId))||owner===campaignId||
        event.targetType==='PHARMACY_PRIZE'&&!owner&&!prizeIds.has(event.targetId??'')
    })
    const proof=allAudits.length>MAX_AUDITS||observed.some(x=>!x.badgeId)?{snapshot:{evidence:'HISTORICAL_INCOMPLETE' as const,targets:[]},reason:'AUDIT_OR_AWARD_INCOMPLETE'}:
      proveHistoricalPharmacyTargets({campaignId,startAt:campaign.startsAt,firstDrawAt:first.drawAt,
        prizes:campaign.PharmacyPrize.map(p=>({...p,hidden:p.isHidden||p.Badge?.visibility!=='PUBLIC'||hidden.has(p.badgeId),
          limited:p.Badge?.serialEdition?.enabled===true&&p.Badge.serialEdition.kind==='LIMITED'})),
        postStartPrizeAudits:audits,observedBadgeIds:observed.flatMap(row=>row.badgeId?[row.badgeId]:[])})
    await tx.pharmacyRankingPeriod.create({data:{campaignId,title:campaign.title,coverUrl:campaign.visualUrl,startsAt:campaign.startsAt,endsAt:campaign.endsAt,
      targetEvidence:proof.snapshot.evidence,targets:[...proof.snapshot.targets] as Prisma.InputJsonValue,ruleVersion:1,
      pointBands:DEFAULT_PHARMACY_RANK_POINTS.map(x=>({...x})),backfillComplete:false}})
    return {status:'INITIALIZED' as const,evidence:proof.snapshot.evidence,reason:proof.reason,backfillComplete:false}
  },{maxWait:3000,timeout:12000})
}

async function recoverUserPrefix(campaignId:string,userId:string){
  return prisma.$transaction(async tx=>{
    const users=await tx.$queryRaw<{id:string}[]>`SELECT id FROM User WHERE id=${userId} FOR UPDATE`
    if(!users.length)return 'MISSING_USER' as const
    await lockCampaign(tx,campaignId)
    const period=await tx.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId}})
    if(period.backfillComplete||period.sealedAt)return 'CLOSED' as const
    const present=await tx.pharmacyRankingUserPeriod.findUnique({where:{campaignId_userId:{campaignId,userId}},select:{actualDraws:true}})
    if(present)return 'EXISTS' as const
    const rows=await tx.pharmacyDraw.findMany({where:{voidedAt:null,campaignId,userId,rankingOrdinal:null},take:MAX_USER_ROWS+1,select:{
      id:true,idempotencyKey:true,drawAt:true,drawCost:true,badgeId:true,prizeType:true,isDuplicate:true,balanceBefore:true,balanceAfter:true,
      PointLogs:{where:{action:'PHARMACY_DRAW_COST'},select:{userId:true,points:true,before:true,after:true}}
    }})
    if(!rows.length)return 'EMPTY' as const
    if(rows.length>MAX_USER_ROWS)throw new Error('RANKING_BACKFILL_USER_LIMIT')
    const firstCapture=await tx.pharmacyDraw.findFirst({where:{voidedAt:null,campaignId,userId,rankingOrdinal:{not:null}},orderBy:{rankingOrdinal:'asc'},select:{rankingOrdinal:true}})
    if(firstCapture&&firstCapture.rankingOrdinal!==rows.length+1)throw new Error('RANKING_BACKFILL_NON_PREFIX_GAP')
    for(const row of rows){
      const logs=row.PointLogs
      const expected=row.drawCost===0?logs.length<=1:logs.length===1
      if(!expected||logs.some(log=>log.userId!==userId||log.points!==-row.drawCost||log.before-log.after!==row.drawCost))
        throw new Error('RANKING_BACKFILL_LEDGER_MISMATCH')
    }
    const {state}=recoverLegacyPharmacyUser(rows,readPharmacyRankingSnapshot(period))
    await tx.pharmacyRankingUserPeriod.create({data:{campaignId,userId,...rankingProjectionFields(state)}})
    return 'RECOVERED' as const
  },{maxWait:3000,timeout:12000})
}

/** Durable per-user rows are checkpoints, never offset pagination or a bulk financial update.
 * Repeated execution of the same scope resumes at remaining users. Any source anomaly
 * aborts instead of inventing a count or allowing captured results to overtake history. */
export async function backfillPharmacyRankingPeriod(campaignId:string,limit=MAX_USERS){
  assertScope(campaignId)
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_USERS)throw new Error('RANKING_BACKFILL_INVALID_LIMIT')
  const period=await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId},select:{backfillComplete:true,sealedAt:true}})
  if(period.backfillComplete||period.sealedAt)return {processed:0,complete:true}
  const users=await prisma.$queryRaw<{userId:string}[]>(Prisma.sql`
    SELECT DISTINCT d.userId FROM PharmacyDraw d
    LEFT JOIN PharmacyRankingUserPeriod p ON p.campaignId=d.campaignId AND p.userId=d.userId
    WHERE d.campaignId=${campaignId} AND d.voidedAt IS NULL AND d.rankingOrdinal IS NULL AND p.userId IS NULL
    ORDER BY d.userId LIMIT ${limit}
  `)
  let processed=0
  for(const user of users){
    const result=await recoverUserPrefix(campaignId,user.userId)
    if(result==='RECOVERED')processed++
  }
  if(users.length)return {processed,complete:false}
  const complete=await prisma.$transaction(async tx=>{
    await lockCampaign(tx,campaignId)
    const status=await tx.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId},select:{backfillComplete:true,sealedAt:true}})
    if(status.backfillComplete||status.sealedAt)return true
    const gaps=await tx.$queryRaw<{mismatches:bigint}[]>`
      SELECT COUNT(*) AS mismatches FROM (
        SELECT userId, COUNT(*) AS qty, SUM(drawCost) AS paid FROM PharmacyDraw
        WHERE campaignId=${campaignId} AND voidedAt IS NULL AND rankingOrdinal IS NULL GROUP BY userId
      ) AS totals
      LEFT JOIN PharmacyRankingUserPeriod p ON p.campaignId=${campaignId} AND p.userId=totals.userId
      WHERE p.userId IS NULL OR p.actualDraws<>totals.qty OR p.cost<>totals.paid
    `
    if(gaps[0]?.mismatches!==BigInt(0))return false
    const projected=await tx.pharmacyRankingUserPeriod.count({where:{campaignId}})
    const distinct=await tx.$queryRaw<{users:bigint}[]>`SELECT COUNT(DISTINCT userId) AS users FROM PharmacyDraw WHERE campaignId=${campaignId} AND voidedAt IS NULL AND rankingOrdinal IS NULL`
    if(BigInt(projected)!==distinct[0]?.users)return false
    await tx.pharmacyRankingPeriod.update({where:{campaignId},data:{backfillComplete:true}})
    return true
  },{maxWait:3000,timeout:12000})
  return {processed,complete}
}


/** A pre-publication recovery rollback removes only derived LEGACY prefix rows.
 * A sealed or consumed event is never rewritten by this tool. Keep the immutable
 * period snapshot; reopening history cannot alter the actual draws or their grants.
 * The release operator must hold the exclusive deployment/repair lock and verify
 * Web reads and settlement are disabled before invoking this separately gated CLI. */
export async function rollbackHistoricalPharmacyRankingPrefix(campaignId:string,limit=MAX_USERS){
  assertScope(campaignId)
  if(process.env.ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED!=='1'||process.env.ANGEL_GIFT_RANKING_READ_ENABLED==='1'||process.env.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED==='1')throw new Error('RANKING_BACKFILL_ROLLBACK_DISABLED')
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_USERS)throw new Error('RANKING_BACKFILL_INVALID_LIMIT')
  return prisma.$transaction(async tx=>{
    await lockCampaign(tx,campaignId)
    const period=await tx.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId},select:{backfillComplete:true,sealedAt:true}})
    if(period.sealedAt||await tx.pharmacyRankingSettlement.count({where:{campaignId}})||await tx.pharmacyRankingDrawBatch.count({where:{campaignId,voidedAt:null,processedAt:{not:null}}}))throw new Error('RANKING_BACKFILL_ROLLBACK_PUBLISHED_OR_CONSUMED')
    const candidates=await tx.pharmacyRankingUserPeriod.findMany({where:{campaignId},select:{userId:true,actualDraws:true,cost:true},orderBy:{userId:'asc'},take:limit})
    for(const row of candidates){
      const source=await tx.pharmacyDraw.aggregate({where:{voidedAt:null,campaignId,userId:row.userId,rankingOrdinal:null},_count:{_all:true},_sum:{drawCost:true}})
      if(source._count._all<1||source._count._all!==row.actualDraws||BigInt(source._sum.drawCost??0)!==row.cost)throw new Error('RANKING_BACKFILL_ROLLBACK_NOT_LEGACY_PREFIX')
    }
    if(period.backfillComplete)await tx.pharmacyRankingPeriod.update({where:{campaignId},data:{backfillComplete:false}})
    const deleted=candidates.length?await tx.pharmacyRankingUserPeriod.deleteMany({where:{campaignId,userId:{in:candidates.map(row=>row.userId)}}}):{count:0}
    if(deleted.count!==candidates.length)throw new Error('RANKING_BACKFILL_ROLLBACK_CHECKPOINT_CHANGED')
    return {processed:deleted.count,complete:deleted.count===0}
  },{maxWait:3000,timeout:12000})
}
