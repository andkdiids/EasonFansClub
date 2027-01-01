import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createAdminActionAudit,adminAuditOperations } from '@/lib/admin-audit'
import { applyPharmacyRankingBatch,emptyPharmacyRankingState,pharmacyCompetitionRanks,pharmacyRankingPoints,type PharmacyRankingState } from '@/lib/pharmacy-ranking-core'
import { recoverLegacyPharmacyUser,legacyDebitClusters,replayProvenLegacyPharmacyClusters } from '@/lib/pharmacy-ranking-history'
import { rankingProjectionFields,readPharmacyRankingSnapshot,readPharmacyRankingState } from '@/lib/pharmacy-ranking-projection'
import { readPharmacyRankingPointBands,writeFinalBoard } from '@/lib/pharmacy-ranking-settlement'

const MAX_DRAW_ROWS=20_000,MAX_PARTICIPANTS=5_000,MAX_AUDIT_BYTES=4*1024*1024
type Db=Prisma.TransactionClient
type RepairInput={operatorId:string;userId:string;campaignId:string;reason:string;confirmation?:string}
type SnapshotRow={userId:string;kind:string;score:number;rank:number;points:number;collected:number;complete:boolean;achievedAt:Date|string;ruleVersion:number}
function normalize(v:unknown):unknown{
 if(typeof v==='bigint')return v.toString()
 if(v instanceof Date)return v.toISOString()
 if(Array.isArray(v))return v.map(normalize)
 if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,normalize(x)]))
 return v
}
const stable=(v:unknown)=>JSON.stringify(normalize(v))
const digest=(v:unknown)=>createHash('sha256').update(stable(v)).digest('hex')
const comparableBoard=(rows:SnapshotRow[])=>rows.map(row=>({kind:row.kind,userId:row.userId,rank:row.rank,score:row.score,points:row.points,collected:row.collected,complete:row.complete,achievedAt:row.achievedAt,ruleVersion:row.ruleVersion})).sort((a,b)=>a.kind.localeCompare(b.kind)||a.userId.localeCompare(b.userId))
type StoredProjection=Awaited<ReturnType<Db['pharmacyRankingUserPeriod']['findMany']>>[number]
function comparableProjection(row:StoredProjection|ReturnType<typeof rankingProjectionFields>|null){
 if(!row)return null
 const {state,evidence,actualDraws,cost,collected,completionOrdinal,completedAt,firstDrawAt,lastDrawAt,fortuneScore,blackScore}=row
 return {state,evidence,actualDraws,cost,collected,completionOrdinal,completedAt,firstDrawAt,lastDrawAt,fortuneScore,blackScore}
}

async function reconstruct(tx:Db,input:RepairInput,snapshot:ReturnType<typeof readPharmacyRankingSnapshot>,proveActiveLegacy=false){
 const source=await tx.pharmacyDraw.findMany({where:{voidedAt:null,campaignId:input.campaignId,userId:input.userId},take:MAX_DRAW_ROWS+1,select:{
  id:true,idempotencyKey:true,drawAt:true,drawCost:true,badgeId:true,prizeType:true,isDuplicate:true,balanceBefore:true,balanceAfter:true,rankingOrdinal:true,
  PointLogs:{where:{action:'PHARMACY_DRAW_COST'},select:{userId:true,points:true,before:true,after:true}},
 }})
 if(!source.length||source.length>MAX_DRAW_ROWS)throw Error('RANKING_REPAIR_SOURCE_BOUNDARY')
 for(const draw of source){
  const logs=draw.PointLogs
  if((draw.drawCost===0?logs.length>1:logs.length!==1)||logs.some(row=>row.userId!==input.userId||row.points!==-draw.drawCost||row.before-row.after!==draw.drawCost))throw Error('RANKING_REPAIR_LEDGER_MISMATCH')
 }
 const legacy=source.filter(row=>row.rankingOrdinal===null)
 const modern=source.filter(row=>row.rankingOrdinal!==null),byId=new Map(modern.map(row=>[row.id,row])),used=new Set<string>()
 let state:PharmacyRankingState=legacy.length?recoverLegacyPharmacyUser(legacy,snapshot).state:emptyPharmacyRankingState(snapshot.evidence)
 if(proveActiveLegacy){
  if(!legacy.length||legacy.some(row=>row.PointLogs.length!==1||row.PointLogs[0].before!==row.balanceBefore||row.PointLogs[0].after!==row.balanceAfter))throw Error('RANKING_ACTIVE_ORDER_UNPROVEN')
  const clusters=legacyDebitClusters(legacy)
  if(!clusters?.length||clusters.length>100)throw Error('RANKING_ACTIVE_ORDER_UNPROVEN')
  for(const cluster of clusters){
   const knownIds=[...cluster.batches.flat().map(row=>row.id),...modern.map(row=>row.id)]
   const other=await tx.pointLog.findFirst({where:{userId:input.userId,createdAt:{gte:cluster.from,lte:cluster.to},points:{not:0},OR:[{pharmacyDrawId:null},{pharmacyDrawId:{notIn:knownIds}}]},select:{id:true}})
   if(other)throw Error('RANKING_ACTIVE_ORDER_UNPROVEN')
  }
  state=replayProvenLegacyPharmacyClusters(clusters,snapshot)
 }
 const events=await tx.pharmacyRankingDrawBatch.findMany({where:{voidedAt:null,campaignId:input.campaignId,userId:input.userId},orderBy:{firstOrdinal:'asc'},take:MAX_DRAW_ROWS+1})
 for(const event of events){
  if(!event.processedAt||event.firstOrdinal!==state.actualDraws+1||!Array.isArray(event.drawIds)||event.drawIds.length!==event.drawCount||![1,5,10].includes(event.drawCount))throw Error('RANKING_REPAIR_ORDER_EVIDENCE')
  const ordered=event.drawIds.map((id,index)=>{
   if(typeof id!=='string'||used.has(id))throw Error('RANKING_REPAIR_DUPLICATE_RESULT')
   const draw=byId.get(id);if(!draw||draw.rankingOrdinal!==event.firstOrdinal+index||draw.prizeType==='BADGE'&&!draw.badgeId)throw Error('RANKING_REPAIR_SOURCE_ORDER')
   used.add(id);return {id,ordinal:draw.rankingOrdinal,cost:draw.drawCost,badgeId:draw.prizeType==='BADGE'?draw.badgeId:null,duplicateReward:draw.prizeType==='BADGE'&&draw.isDuplicate,drawAt:draw.drawAt.toISOString()}
  })
  state=applyPharmacyRankingBatch(state,snapshot,ordered)
 }
 if(used.size!==modern.length||state.actualDraws!==source.length||state.cost!==source.reduce((sum,row)=>sum+row.drawCost,0))throw Error('RANKING_REPAIR_SOURCE_MISMATCH')
 return {state,sourceIds:source.map(row=>row.id).sort(),sourceDigest:digest(source.sort((a,b)=>a.id.localeCompare(b.id)))}
}
/** Rebuild a single participant from actual successful source, then re-rank the
 * entire affected sealed period. The caller cannot supply scores, dates, targets or points.
 * Read/settlement must be off and the operator must hold the production repair lock.
 * Preview token is bound to operator, reason, before/after state, source and complete boards. */
export async function repairSealedPharmacyRankingUser(input:RepairInput){
 if(process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED!=='1'||process.env.ANGEL_GIFT_RANKING_READ_ENABLED==='1'||process.env.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED==='1')throw Error('RANKING_REPAIR_DISABLED')
 const reason=input.reason.trim()
 if(!input.operatorId||!input.userId||!input.campaignId||reason.length<5||reason.length>500)throw Error('RANKING_REPAIR_INVALID_SCOPE')
 return prisma.$transaction(async tx=>{
  const actor=await tx.user.findUnique({where:{id:input.operatorId},select:{role:true,status:true,isDeleted:true}})
  if(!actor||actor.status!=='ACTIVE'||actor.isDeleted||!(actor.role==='SUPER_ADMIN'||actor.role==='ADMIN'&&await tx.adminPermission.findFirst({where:{userId:input.operatorId,permissionKey:'angel_gift_manage',enabled:true},select:{id:true}})))throw Error('RANKING_REPAIR_FORBIDDEN')
  await tx.$queryRaw`SELECT id FROM User WHERE id=${input.userId} FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM PharmacyCampaign WHERE id=${input.campaignId} FOR UPDATE`
  const period=await tx.pharmacyRankingPeriod.findUnique({where:{campaignId:input.campaignId}})
  if(!period?.sealedAt||!period.backfillComplete||await tx.pharmacyRankingDrawBatch.count({where:{voidedAt:null,campaignId:input.campaignId,processedAt:null}}))throw Error('RANKING_REPAIR_PERIOD_NOT_SEALED')
  const snapshot=readPharmacyRankingSnapshot(period),bands=readPharmacyRankingPointBands(period.pointBands)
  const rebuilt=await reconstruct(tx,input,snapshot),next=rankingProjectionFields(rebuilt.state)
  const all=await tx.pharmacyRankingUserPeriod.findMany({where:{campaignId:input.campaignId},orderBy:{userId:'asc'},take:MAX_PARTICIPANTS+1})
  if(all.length>MAX_PARTICIPANTS)throw Error('RANKING_REPAIR_IMPACT_LIMIT')
  const original=all.find(row=>row.userId===input.userId)??null
  // All unaffected participants must already match the actual source; do not hide
  // unrelated discrepancies when correcting one person's verified projection.
  const totals=await tx.pharmacyDraw.groupBy({by:['userId'],where:{voidedAt:null,campaignId:input.campaignId},_count:{_all:true},_sum:{drawCost:true},take:MAX_PARTICIPANTS+1,orderBy:{userId:'asc'}})
  if(totals.length>MAX_PARTICIPANTS)throw Error('RANKING_REPAIR_IMPACT_LIMIT')
  const expectedSource=new Map(totals.map(r=>[r.userId,{qty:r._count._all,cost:BigInt(r._sum.drawCost??0)}]))
  const projections=[...all.filter(row=>row.userId!==input.userId),{userId:input.userId,...next}]
  if(projections.length!==expectedSource.size||projections.some(row=>{const source=expectedSource.get(row.userId);return !source||source.qty!==row.actualDraws||source.cost!==row.cost}))throw Error('RANKING_REPAIR_OTHER_PROJECTION_MISMATCH')
  const existing=await tx.pharmacyRankingSettlement.findMany({where:{campaignId:input.campaignId},orderBy:[{kind:'asc'},{userId:'asc'}],take:MAX_PARTICIPANTS*2+1})
  if(existing.length>MAX_PARTICIPANTS*2)throw Error('RANKING_REPAIR_IMPACT_LIMIT')
  const beforeBoard=comparableBoard(existing)
  const legacyUsers=new Set((await tx.pharmacyDraw.groupBy({by:['userId'],where:{voidedAt:null,campaignId:input.campaignId,rankingOrdinal:null}})).map(row=>row.userId))
  const provedComplete=(row:{collected:number;completionOrdinal:number|null})=>row.completionOrdinal!==null||snapshot.evidence==='VERIFIED'&&snapshot.targets.length>0&&row.collected===snapshot.targets.length
  const afterRows:SnapshotRow[]=[]
  for(const kind of ['FORTUNE','BLACK'] as const){
   const ranked=pharmacyCompetitionRanks(projections.flatMap(row=>{
    const historical=row.evidence==='HISTORICAL_INCOMPLETE'&&legacyUsers.has(row.userId)
    const score=row.evidence==='VERIFIED'?(kind==='FORTUNE'?row.fortuneScore:row.blackScore):historical&&(kind==='BLACK'||provedComplete(row))?row.actualDraws:null
    const achieved=row.completedAt??row.lastDrawAt
    if(score===null||score<=0)return []
    if(!achieved)throw Error('RANKING_REPAIR_OTHER_PROJECTION_MISMATCH')
    return [{userId:row.userId,score,achievedAt:achieved.toISOString()}]
   }),kind)
   const persons=new Map(projections.map(row=>[row.userId,row]))
   for(const row of ranked){const person=persons.get(row.userId)!;afterRows.push({kind,userId:row.userId,score:row.score,rank:row.rank,points:pharmacyRankingPoints(row.rank,bands),collected:person.collected,complete:provedComplete(person),achievedAt:row.achievedAt,ruleVersion:period.ruleVersion})}
  }
  const afterBoard=comparableBoard(afterRows)
  const before=comparableProjection(original),after=comparableProjection(next)
  if(stable(before)===stable(after)&&stable(beforeBoard)===stable(afterBoard))return {status:'NO_CHANGE' as const}
  const audit={scope:'PHARMACY_RANKING_RECONSTRUCTION',sourceDigest:rebuilt.sourceDigest,drawIds:rebuilt.sourceIds,before,after,beforeBoard,afterBoard,ruleVersion:period.ruleVersion,participantCount:projections.length,periodSealedAt:period.sealedAt,reason}
  if(Buffer.byteLength(stable(audit),'utf8')>MAX_AUDIT_BYTES)throw Error('RANKING_REPAIR_AUDIT_LIMIT')
  const confirmation=digest({operatorId:input.operatorId,userId:input.userId,campaignId:input.campaignId,reason,audit})
  if(input.confirmation===undefined)return {status:'PREVIEW' as const,confirmation,draws:rebuilt.state.actualDraws,participants:projections.length,beforeRows:beforeBoard.length,afterRows:afterBoard.length}
  if(input.confirmation!==confirmation)throw Error('RANKING_REPAIR_CONFIRMATION_CHANGED')
  await tx.pharmacyRankingUserPeriod.upsert({where:{campaignId_userId:{campaignId:input.campaignId,userId:input.userId}},create:{campaignId:input.campaignId,userId:input.userId,...next},update:next})
  await tx.pharmacyRankingSettlement.deleteMany({where:{campaignId:input.campaignId}})
  for(const kind of ['FORTUNE','BLACK'] as const)await writeFinalBoard(tx,{campaignId:input.campaignId,kind,bands,settledAt:period.sealedAt,ruleVersion:period.ruleVersion})
  const actual=comparableBoard(await tx.pharmacyRankingSettlement.findMany({where:{campaignId:input.campaignId},orderBy:[{kind:'asc'},{userId:'asc'}]}))
  if(stable(actual)!==stable(afterBoard))throw Error('RANKING_REPAIR_RECALCULATION_MISMATCH')
  await createAdminActionAudit(tx,{operatorId:input.operatorId,action:'UPDATE_SETTING',operationType:adminAuditOperations.ANGEL_GIFT_CAMPAIGN_UPDATE,targetType:'PHARMACY_RANKING_RECONSTRUCTION',targetId:input.campaignId,targetUserId:input.userId,reason,metadata:JSON.parse(stable({...audit,confirmation})) as Prisma.InputJsonValue})
  return {status:'APPLIED' as const,draws:rebuilt.state.actualDraws,participants:projections.length,beforeRows:beforeBoard.length,afterRows:afterBoard.length}
 },{maxWait:3000,timeout:30_000})
}

/** Active-period only: rederive a previously completed legacy participant from
 * the immutable target snapshot, proven debit order and all captured events.
 * User -> campaign locks fence draws, projection and settlement. No writes to
 * source draws, asset ownership, balances, or settled history. */
export async function repairActiveLegacyPharmacyRankingUser(input:RepairInput){
 if(process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED!=='1')throw Error('RANKING_REPAIR_DISABLED')
 const reason=input.reason.trim()
 if(!input.operatorId||!input.userId||!input.campaignId||reason.length<5||reason.length>500)throw Error('RANKING_REPAIR_INVALID_SCOPE')
 return prisma.$transaction(async tx=>{
  const actor=await tx.user.findUnique({where:{id:input.operatorId},select:{role:true,status:true,isDeleted:true}})
  if(!actor||actor.status!=='ACTIVE'||actor.isDeleted||!(actor.role==='SUPER_ADMIN'||actor.role==='ADMIN'&&await tx.adminPermission.findFirst({where:{userId:input.operatorId,permissionKey:'angel_gift_manage',enabled:true},select:{id:true}})))throw Error('RANKING_REPAIR_FORBIDDEN')
  await tx.$queryRaw`SELECT id FROM User WHERE id=${input.userId} FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM PharmacyCampaign WHERE id=${input.campaignId} FOR UPDATE`
  const period=await tx.pharmacyRankingPeriod.findUnique({where:{campaignId:input.campaignId},include:{Campaign:{select:{status:true,startsAt:true,endsAt:true}}}})
  const now=new Date()
  if(!period||period.sealedAt||!period.backfillComplete||period.targetEvidence!=='VERIFIED'||!['ACTIVE','SCHEDULED','PAUSED'].includes(period.Campaign.status)||
   period.Campaign.startsAt&&period.Campaign.startsAt>now||period.Campaign.endsAt&&period.Campaign.endsAt<=now)throw Error('RANKING_ACTIVE_REPAIR_PERIOD_INVALID')
  const snapshot=readPharmacyRankingSnapshot(period)
  const original=await tx.pharmacyRankingUserPeriod.findUnique({where:{campaignId_userId:{campaignId:input.campaignId,userId:input.userId}}})
  if(!original||original.evidence==='VERIFIED')return {status:'NO_CHANGE' as const}
  if(!snapshot.targets.length||original.collected!==snapshot.targets.length||original.completionOrdinal!==null)return {status:'UNPROVEN' as const}
  if(await tx.pharmacyRankingDrawBatch.count({where:{voidedAt:null,campaignId:input.campaignId,userId:input.userId,processedAt:null}}))return {status:'WAITING_EVENTS' as const}
  let rebuilt:Awaited<ReturnType<typeof reconstruct>>
  try{rebuilt=await reconstruct(tx,input,snapshot,true)}catch(e){if(e instanceof Error&&e.message==='RANKING_ACTIVE_ORDER_UNPROVEN')return {status:'UNPROVEN' as const};throw e}
  const next=rankingProjectionFields(rebuilt.state)
  if(next.completionOrdinal===null||next.evidence!=='VERIFIED'||next.actualDraws!==original.actualDraws||next.cost!==original.cost||
   next.collected!==original.collected||stable(readPharmacyRankingState(original.state).obtainedBadgeIds)!==stable(rebuilt.state.obtainedBadgeIds))throw Error('RANKING_ACTIVE_REPAIR_SOURCE_MISMATCH')
  const audit={scope:'PHARMACY_RANKING_ACTIVE_LEGACY_RECONSTRUCTION',sourceDigest:rebuilt.sourceDigest,drawIds:rebuilt.sourceIds,
   before:comparableProjection(original),after:comparableProjection(next),ruleVersion:period.ruleVersion,evidence:'EXCLUSIVE_DEBIT_CLUSTERS_AND_CAPTURED_ORDINALS',reason}
  if(Buffer.byteLength(stable(audit),'utf8')>MAX_AUDIT_BYTES)throw Error('RANKING_REPAIR_AUDIT_LIMIT')
  const confirmation=digest({operatorId:input.operatorId,userId:input.userId,campaignId:input.campaignId,reason,audit})
  if(input.confirmation===undefined)return {status:'PREVIEW' as const,confirmation,actualDraws:next.actualDraws,completionOrdinal:next.completionOrdinal}
  if(input.confirmation!==confirmation)throw Error('RANKING_REPAIR_CONFIRMATION_CHANGED')
  await tx.pharmacyRankingUserPeriod.update({where:{campaignId_userId:{campaignId:input.campaignId,userId:input.userId}},data:next})
  await createAdminActionAudit(tx,{operatorId:input.operatorId,action:'UPDATE_SETTING',operationType:adminAuditOperations.ANGEL_GIFT_CAMPAIGN_UPDATE,targetType:'PHARMACY_RANKING_ACTIVE_LEGACY_RECONSTRUCTION',targetId:input.campaignId,targetUserId:input.userId,reason,metadata:JSON.parse(stable({...audit,confirmation})) as Prisma.InputJsonValue})
  return {status:'APPLIED' as const,actualDraws:next.actualDraws,completionOrdinal:next.completionOrdinal}
 },{maxWait:3000,timeout:12_000,isolationLevel:'ReadCommitted'})
}
