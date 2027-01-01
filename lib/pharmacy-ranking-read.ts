import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { publicImageUrl } from '@/lib/images'
import { activeUserBadgeWhere } from '@/lib/badge-validity'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { effectivePharmacyCampaignStatus, resolvePharmacyCampaigns, selectPharmacyCampaign } from '@/lib/pharmacy'
import { pharmacyRankingPublicProgress, type PharmacyRankingKind } from '@/lib/pharmacy-ranking-core'
import { readPharmacyRankingSnapshot, readPharmacyRankingState } from '@/lib/pharmacy-ranking-projection'
import {effectivePeriodRows,effectiveHistoricalTotals,verifiedCollection,referencePeriodRows,referenceHistoryRows,recoveredHistoricalCollectionCondition,recoveredHistoricalFortuneRows,type HistoricalRecoveredTarget} from '@/lib/pharmacy-ranking-effective'

const BOARD_PAGE_SIZE=100
const ARCHIVE_PAGE_SIZE=20
const MAX_PAGE=1000
const cache=new Map<string,{expires:number;value:Promise<unknown>}>()
const CACHE_MS=15_000

/** Cache only shared, server-side projections, never a viewer's permission/progress or authenticated response. */
function sharedRankingCache<T>(key:string,read:()=>Promise<T>):Promise<T>{
  const now=Date.now(),present=cache.get(key)
  if(present&&present.expires>now)return present.value as Promise<T>
  if(cache.size>=96){for(const [id,entry] of cache)if(entry.expires<=now)cache.delete(id);if(cache.size>=96){const first=cache.keys().next().value;if(first)cache.delete(first)}}
  const value=read().catch(error=>{if(cache.get(key)?.value===value)cache.delete(key);throw error})
  cache.set(key,{expires:now+CACHE_MS,value});return value
}
export function rankingPage(value:unknown){const n=Number(value??1);return Number.isSafeInteger(n)&&n>0&&n<=MAX_PAGE?n:1}
function number(value:number|bigint|null|undefined){const n=Number(value??0);if(!Number.isSafeInteger(n)||n<0)throw new Error('RANKING_COUNT_OUT_OF_RANGE');return n}
async function visibleCampaigns(){
  const campaigns=await prisma.pharmacyCampaign.findMany({where:{status:{not:'DRAFT'}},select:{id:true,title:true,visualUrl:true,startsAt:true,endsAt:true,status:true,createdAt:true},orderBy:{createdAt:'desc'},take:1000})
  return resolvePharmacyCampaigns(campaigns)
}

/** Ended campaigns with no committed draw are not selectable public archives.
 * Check the indexed source, not an asynchronous projection, and cache only
 * this shared non-personal eligibility. Never delete or rewrite the campaign. */
async function publicRankingCampaigns(){
  const selection=await visibleCampaigns()
  const ids=selection.endedCampaigns.map(c=>c.id).sort()
  if(!ids.length)return {selection,visible:selection}
  const populated=await sharedRankingCache('archive-periods:'+ids.join(','),async()=>{
    const rows=await prisma.$queryRaw<{id:string}[]>(Prisma.sql`SELECT c.id FROM PharmacyCampaign c WHERE c.id IN (${Prisma.join(ids)}) AND EXISTS (SELECT 1 FROM PharmacyDraw d WHERE d.campaignId=c.id AND d.voidedAt IS NULL)`)
    return new Set(rows.map(r=>r.id))
  })
  const ended=new Set(ids)
  return {selection,visible:resolvePharmacyCampaigns(selection.campaigns.filter(c=>!ended.has(c.id)||populated.has(c.id)))}
}

type PeriodRow={userId:string;score:number;finalRank:number|bigint;collected:number;complete:boolean|number|null;achievedAt:Date;historicalActual:boolean|number}
type SummaryRow={actual:bigint|number;participants:bigint|number;complete:bigint|number}
async function sharedStats(campaignId:string|null){
  return sharedRankingCache('stats:'+String(campaignId),async()=>{
    const [global]=await prisma.$queryRaw<SummaryRow[]>`SELECT COALESCE(SUM(actualDraws),0) actual,COUNT(DISTINCT userId) participants,COALESCE(SUM(completionOrdinal IS NOT NULL),0) complete FROM PharmacyRankingUserPeriod`
    const [period]=campaignId?await prisma.$queryRaw<SummaryRow[]>(Prisma.sql`SELECT COALESCE(SUM(p.actualDraws),0) actual,COUNT(*) participants,COALESCE(SUM(p.completionOrdinal IS NOT NULL OR (p.evidence='HISTORICAL_INCOMPLETE' AND ${verifiedCollection})),0) complete FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId WHERE p.campaignId=${campaignId}`):[]
    return {lifetimeDraws:number(global?.actual),lifetimeParticipants:number(global?.participants),periodDraws:number(period?.actual),periodParticipants:number(period?.participants),periodComplete:number(period?.complete)}
  })
}

async function periodBoard(campaignId:string,kind:PharmacyRankingKind,sealed:boolean,page:number){
  const offset=(page-1)*BOARD_PAGE_SIZE
  return sharedRankingCache(`board:v2:${campaignId}:${kind}:${sealed}:${page}`,async()=>{
    const ranked=effectivePeriodRows(kind,campaignId,sealed)
    const [rows,total]=await Promise.all([
      prisma.$queryRaw<PeriodRow[]>(Prisma.sql`SELECT userId,score,finalRank,collected,complete,achievedAt,historicalActual FROM (${ranked}) ranked ORDER BY finalRank,achievedAt,userId LIMIT ${BOARD_PAGE_SIZE} OFFSET ${offset}`),
      prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM (${ranked}) ranked`),
    ]);const officialTotal=number(total[0]?.n)
    if(officialTotal>0)return {rows,total:officialTotal,reference:false}
    const reference=referencePeriodRows(campaignId,kind)
    const [preview,count]=await Promise.all([
      prisma.$queryRaw<PeriodRow[]>(Prisma.sql`SELECT userId,score,finalRank,collected,complete,achievedAt,historicalActual FROM (${reference}) r ORDER BY finalRank,achievedAt,userId LIMIT ${BOARD_PAGE_SIZE} OFFSET ${offset}`),
      prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM (${reference}) r`),
    ])
    return {rows:preview,total:number(count[0]?.n),reference:true}
  })
}
async function visibleUsers(ids:string[]){
  if(!ids.length)return new Map<string,{uid:number|null;nickname:string;avatarUrl:string|null}>()
  const users=await prisma.user.findMany({where:{id:{in:ids}},select:{id:true,uid:true,nickname:true,nicknameModerationStatus:true,isDeleted:true,avatarUrl:true,Profile:{select:{displayName:true,displayNameModerationStatus:true,avatarUrl:true}}}})
  return new Map(users.map(user=>[user.id,user.isDeleted?{uid:null,nickname:'已註銷院友',avatarUrl:null}:{uid:user.uid,nickname:getPublicUserDisplayName(user),avatarUrl:publicImageUrl(user.Profile?.avatarUrl||user.avatarUrl)}]))
}

async function myPeriodRow(campaignId:string,userId:string,kind:PharmacyRankingKind,sealed:boolean){
  const rows=await prisma.$queryRaw<PeriodRow[]>(Prisma.sql`SELECT userId,score,finalRank,collected,complete,achievedAt,historicalActual FROM (${effectivePeriodRows(kind,campaignId,sealed)}) ranked WHERE userId=${userId}`)
  return rows[0]??null
}
function knownCollection(state:ReturnType<typeof readPharmacyRankingState>|null,snapshot:ReturnType<typeof readPharmacyRankingSnapshot>){
  if(!state||snapshot.evidence!=='VERIFIED')return null
  return snapshot.targets.length>0&&snapshot.targets.every(target=>state.obtainedTargetIds.includes(target.badgeId))
}
type HistoricalOwnedProgress={collected:number;total:number|null;basis:'OWNERSHIP';ownedComplete:boolean|null}
/** An incomplete historical target snapshot does not imply zero collected.
 * Compare current configured prize membership to actual committed badge awards.
 * This is a display-only current ownership view, never a historical draw score.
 * Do not disclose unrevealed, secret, relation-hidden, or other-user hidden badges. */
async function historicalOwnershipTargets(campaignId:string){
  return sharedRankingCache('historical-ownership-targets:'+campaignId,async()=>{
    const [prizes,awards]=await Promise.all([
      prisma.pharmacyPrize.findMany({where:{campaignId,type:'BADGE',badgeId:{not:null}},select:{badgeId:true,enabled:true,isHidden:true,Badge:{select:{visibility:true}}}}),
      prisma.pharmacyDraw.groupBy({by:['badgeId','isHiddenBadge'],where:{voidedAt:null,campaignId,prizeType:'BADGE',badgeId:{not:null}}}),
    ])
    const configured=new Set(prizes.flatMap(p=>p.enabled&&p.badgeId?[p.badgeId]:[]))
    const observed=new Set(awards.flatMap(a=>a.badgeId?[a.badgeId]:[]))
    const historicalHidden=new Set(awards.flatMap(a=>a.isHiddenBadge&&a.badgeId?[a.badgeId]:[]))
    const visible=prizes.flatMap(p=>p.badgeId&&(configured.has(p.badgeId)||observed.has(p.badgeId))&&!p.isHidden&&!historicalHidden.has(p.badgeId)&&p.Badge?.visibility==='PUBLIC'?[p.badgeId]:[])
    const ids=[...new Set(visible)].sort()
    const completeSet=configured.size>0&&configured.size===observed.size&&[...configured].every(id=>observed.has(id))&&ids.length===configured.size
    return {ids,total:completeSet?ids.length:null}
  })
}
/** Only corroborated public historical membership may contribute a recovered
 * statistical completion. UserBadge ownership is not a draw result. */
async function historicalRecoveredTargets():Promise<HistoricalRecoveredTarget[]>{
 const periods=await prisma.pharmacyRankingPeriod.findMany({where:{targetEvidence:'HISTORICAL_INCOMPLETE',backfillComplete:true,sealedAt:{not:null}},select:{campaignId:true},orderBy:{campaignId:'asc'}})
 return sharedRankingCache('historic-recovered-targets:v1:'+periods.map(p=>p.campaignId).join(','),async()=>{
   const result:HistoricalRecoveredTarget[]=[]
   for(const period of periods){const target=await historicalOwnershipTargets(period.campaignId);if(target.total!==null&&target.ids.length===target.total)result.push({campaignId:period.campaignId,badgeIds:target.ids})}
   return result
 })
}
async function historicalOwnershipView(campaignId:string,userIds:string[],viewerId:string){
  const {ids,total}=await historicalOwnershipTargets(campaignId)
  const now=new Date()
  // Only displayed page users and the authenticated viewer. Never cache ownership
  // reads across viewers; a hidden ownership row is not visible to other users.
  const owners=ids.length?await prisma.userBadge.findMany({where:{userId:{in:[...new Set([...userIds,viewerId])]},badgeId:{in:ids},...activeUserBadgeWhere(now),revokedAt:null,AND:[{OR:[{userId:viewerId},{isHidden:false}]}]},select:{userId:true,badgeId:true,isHidden:true}}):[]
  const personal=new Map<string,Set<string>>(),publicOwned=new Map<string,Set<string>>()
  for(const owner of owners){
    const own=personal.get(owner.userId)??new Set<string>();own.add(owner.badgeId);personal.set(owner.userId,own)
    if(!owner.isHidden){const pub=publicOwned.get(owner.userId)??new Set<string>();pub.add(owner.badgeId);publicOwned.set(owner.userId,pub)}
  }
  const progress=(id:string,self=false):HistoricalOwnedProgress=>{
    const collected=(self?personal:publicOwned).get(id)?.size??0
    return {collected,total,basis:'OWNERSHIP',ownedComplete:total===null?null:collected===total?true:self?false:null}
  }
  const periodOwnedComplete=total===null?undefined:await sharedRankingCache('historical-public-owned-complete:'+campaignId+':'+ids.join(','),async()=>{
    const [row]=await prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM (
      SELECT ub.userId FROM UserBadge ub JOIN PharmacyRankingUserPeriod p ON p.userId=ub.userId AND p.campaignId=${campaignId} AND p.actualDraws>0
      WHERE ub.badgeId IN (${Prisma.join(ids)}) AND ub.status='ACTIVE' AND ub.revokedAt IS NULL AND (ub.expiresAt IS NULL OR ub.expiresAt>${now}) AND ub.isHidden=FALSE
      GROUP BY ub.userId HAVING COUNT(DISTINCT ub.badgeId)=${total}) owners`)
    return number(row?.n)
  })
  return {progress,periodOwnedComplete}
}
const rowRank=(row:PeriodRow|null)=>row?number(row.finalRank):null
export async function readRankingBoard(userId:string,input:{campaignId:string|null;kind:PharmacyRankingKind;page:number}){
  const {selection,visible}=await publicRankingCampaigns()
  if(input.campaignId&&!selectPharmacyCampaign(selection,input.campaignId))return null
  const selected=selectPharmacyCampaign(visible,input.campaignId)??(input.campaignId?visible.endedCampaigns[0]??selectPharmacyCampaign(visible):null)
  const myUser=(await visibleUsers([userId])).get(userId)??{uid:null,nickname:'我的排名',avatarUrl:null}
  const periods=visible.campaigns.map(c=>({id:c.id,title:c.title,coverUrl:publicImageUrl(c.visualUrl),startsAt:c.startsAt,endsAt:c.endsAt,status:effectivePharmacyCampaignStatus(c)}))
  if(!selected)return {periods,current:null,kind:input.kind,page:input.page,pageSize:BOARD_PAGE_SIZE,rows:[],total:0,my:null,stats:await sharedStats(null)}
  const campaignId=selected.id
  const [period,mine,actual]=await Promise.all([
    prisma.pharmacyRankingPeriod.findUnique({where:{campaignId}}),
    prisma.pharmacyRankingUserPeriod.findUnique({where:{campaignId_userId:{campaignId,userId}}}),
    prisma.pharmacyDraw.count({where:{voidedAt:null,campaignId,userId}}),
  ])
  const current={...periods.find(c=>c.id===campaignId)!,title:period?.title??selected.title,coverUrl:publicImageUrl(period?.coverUrl??selected.visualUrl),sealed:Boolean(period?.sealedAt),ready:Boolean(period?.backfillComplete),historicalIncomplete:period?.targetEvidence==='HISTORICAL_INCOMPLETE'}
  const stats=await sharedStats(campaignId)
  if(!period?.backfillComplete||current.status==='SCHEDULED')return {periods,current,kind:input.kind,page:input.page,pageSize:BOARD_PAGE_SIZE,rows:[],total:0,my:{user:myUser,actualDraws:actual,rank:null,score:null,complete:null,progress:null,syncing:actual>0,rankReason:current.status==='SCHEDULED'?'NOT_PARTICIPATED':actual?'SYNCING':'NOT_PARTICIPATED'},stats}
  const snapshot=readPharmacyRankingSnapshot(period)
  const ownState=mine?readPharmacyRankingState(mine.state):null
  const ownProgress=ownState?pharmacyRankingPublicProgress(ownState,snapshot):null
  // Public progress is omitted unless this viewer is allowed to know every hidden target.
  // No target identifiers, hidden quantities or per-user spend enter the public DTO.
  const canShowTotal=snapshot.evidence==='VERIFIED'&&(!snapshot.targets.some(t=>t.hidden)||ownProgress?.total!==null&&ownProgress?.total!==undefined)
  const board=await periodBoard(campaignId,input.kind,Boolean(period.sealedAt),input.page)
  const users=await visibleUsers(board.rows.map(r=>r.userId))
  const ownership=snapshot.evidence==='HISTORICAL_INCOMPLETE'&&current.status==='ENDED'?await historicalOwnershipView(campaignId,board.rows.map(r=>r.userId),userId):null
  const myRow=await myPeriodRow(campaignId,userId,input.kind,Boolean(period.sealedAt))
  const score=myRow?number(myRow.score):null
  const syncing=actual!==(mine?.actualDraws??0)
  const rank=syncing?null:rowRank(myRow)
  const referenceRow=rank===null&&actual>0&&!syncing?(await prisma.$queryRaw<PeriodRow[]>(Prisma.sql`SELECT * FROM (${referencePeriodRows(campaignId,input.kind,false)}) r WHERE r.userId=${userId}`))[0]??null:null
  const referenceRank=rowRank(referenceRow)
  const ownComplete=knownCollection(ownState,snapshot)
  const rankReason=syncing?'SYNCING':rank!==null?'RANKED':actual===0?'NOT_PARTICIPATED':ownComplete===false&&input.kind==='FORTUNE'?'NOT_COMPLETE':'HISTORICAL_INCOMPLETE'
  return {periods,current,kind:input.kind,page:input.page,pageSize:BOARD_PAGE_SIZE,total:board.total,reference:board.reference,stats:{...stats,...(ownership?.periodOwnedComplete===undefined?{}:{periodOwnedComplete:ownership.periodOwnedComplete})},
    rows:board.rows.map(row=>({user:users.get(row.userId)??{uid:null,nickname:'已註銷院友',avatarUrl:null},rank:number(row.finalRank),score:number(row.score),complete:row.complete===null?null:Boolean(row.complete),historicalActual:Boolean(row.historicalActual),progress:ownership?ownership.progress(row.userId,row.userId===userId):canShowTotal?{collected:row.collected,total:snapshot.targets.length}:null})),
    my:{user:myUser,actualDraws:actual,rank,score:syncing?null:(score??(referenceRow?number(referenceRow.score):null)),complete:ownComplete,rankReason,referenceRank,historicalActual:Boolean((myRow??referenceRow)?.historicalActual),progress:ownership?ownership.progress(userId,true):ownProgress?{collected:ownProgress.collected,total:ownProgress.total}:snapshot.evidence==='VERIFIED'?{collected:0,total:canShowTotal?snapshot.targets.length:null}:null,syncing,locked:ownState?.completionOrdinal!==null&&ownState?.completionOrdinal!==undefined}}
}

type TotalRow={userId:string;points:bigint|number;rank:bigint|number;listed:bigint|number;bestRank:number|null;participated:bigint|number;validDraws:number|bigint;historicalActualPeriods:number|bigint}
export async function readRankingHistoryTotal(userId:string,kind:PharmacyRankingKind,page:number){
  const recovered=kind==='FORTUNE'?await historicalRecoveredTargets():[]
  const totalQuery=effectiveHistoricalTotals(kind,recovered)
  const board=await sharedRankingCache(`history:v3:${kind}:${page}:${recovered.map(p=>p.campaignId+':'+p.badgeIds.join('.')).join('|')}`,async()=>{
    const [rows,total]=await Promise.all([
      prisma.$queryRaw<TotalRow[]>(Prisma.sql`SELECT * FROM (${totalQuery}) ranked ORDER BY ranked.\`rank\`,ranked.userId LIMIT ${BOARD_PAGE_SIZE} OFFSET ${(page-1)*BOARD_PAGE_SIZE}`),
      prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM (${totalQuery}) ranked`),
    ]);const officialTotal=number(total[0]?.n)
    if(officialTotal>0)return {rows,total:officialTotal,reference:false,referenceUnsettled:false}
    const [sealed]=await prisma.$queryRaw<{n:bigint}[]>`SELECT COUNT(*) n FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId WHERE rp.sealedAt IS NOT NULL AND rp.backfillComplete=TRUE AND p.actualDraws>0`
    const sealedOnly=number(sealed?.n)>0
    const ref=referenceHistoryRows(kind,sealedOnly)
    const [preview,refCount]=await Promise.all([
      prisma.$queryRaw<TotalRow[]>(Prisma.sql`SELECT * FROM (${ref}) ranked ORDER BY ranked.\`rank\`,ranked.userId LIMIT ${BOARD_PAGE_SIZE} OFFSET ${(page-1)*BOARD_PAGE_SIZE}`),
      prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM (${ref}) ranked`),
    ])
    return {rows:preview,total:number(refCount[0]?.n),reference:true,referenceUnsettled:!sealedOnly}
  })
  const mine=await prisma.$queryRaw<TotalRow[]>(Prisma.sql`SELECT * FROM (${totalQuery}) ranked WHERE ranked.userId=${userId}`)
  const users=await visibleUsers(board.rows.map(r=>r.userId))
  const dto=(r:TotalRow)=>({rank:number(r.rank),points:number(r.points),listed:number(r.listed),bestRank:number(r.bestRank),participated:number(r.participated),validDraws:number(r.validDraws),historicalActualPeriods:number(r.historicalActualPeriods),rankReason:'RANKED'})
  let my:{rank:number|null;points:number;listed:number;bestRank:number|null;participated:number;validDraws:number;historicalActualPeriods:number;rankReason:string;referenceRank?:number|null}
  if(mine[0])my=dto(mine[0])
  else{
    const [participated,unsettled,unknown,amount]=await Promise.all([
      prisma.pharmacyRankingUserPeriod.count({where:{userId,Period:{sealedAt:{not:null}}}}),
      prisma.pharmacyRankingUserPeriod.count({where:{userId,Period:{sealedAt:null}}}),
      prisma.pharmacyRankingUserPeriod.count({where:{userId,Period:{sealedAt:{not:null},targetEvidence:'HISTORICAL_INCOMPLETE'}}}),
      prisma.$queryRaw<{validDraws:bigint;historicalActualPeriods:bigint}[]>(Prisma.sql`SELECT COALESCE(SUM(score),0) validDraws,COALESCE(SUM(historicalActual),0) historicalActualPeriods FROM (${effectivePeriodRows('BLACK',null,true)}) a WHERE userId=${userId}`),
    ])
    const ref=(participated||(!board.referenceUnsettled&&board.reference))?referenceHistoryRows(kind,true,false):referenceHistoryRows(kind,false,false)
    const personalRef=(await prisma.$queryRaw<TotalRow[]>(Prisma.sql`SELECT * FROM (${ref}) r WHERE r.userId=${userId}`))[0]
    my={rank:null,referenceRank:personalRef?number(personalRef.rank):null,points:0,listed:0,bestRank:null,participated,validDraws:number(personalRef?.validDraws??amount[0]?.validDraws),historicalActualPeriods:number(personalRef?.historicalActualPeriods??amount[0]?.historicalActualPeriods),rankReason:participated===0?(unsettled?'NOT_SETTLED':'NOT_PARTICIPATED'):unknown?'HISTORICAL_INCOMPLETE':kind==='FORTUNE'?'NOT_COMPLETE':'NOT_SETTLED'}
  }
  return {kind,page,pageSize:BOARD_PAGE_SIZE,total:board.total,reference:board.reference,referenceUnsettled:board.referenceUnsettled,rows:board.rows.map(r=>({...dto(r),user:users.get(r.userId)??{uid:null,nickname:'已註銷院友',avatarUrl:null}})),my:{...my,user:(await visibleUsers([userId])).get(userId)??{uid:null,nickname:'我的排名',avatarUrl:null}},stats:await sharedStats(null)}
}
/** Own archive only: committed source controls absolute counts; projection provides ordered statistics and ranks. */
export async function readRankingArchive(userId:string,page:number,campaignId?:string|null){
  const recovered=await historicalRecoveredTargets()
  const where={userId,...(campaignId?{campaignId}:{})}
  const [source,rows,total,completed,best]=await Promise.all([
    prisma.pharmacyDraw.aggregate({where:{voidedAt:null,userId},_count:{_all:true},_sum:{drawCost:true}}),
    prisma.pharmacyRankingUserPeriod.findMany({where,orderBy:[{Period:{startsAt:'desc'}},{campaignId:'desc'}],skip:(page-1)*ARCHIVE_PAGE_SIZE,take:ARCHIVE_PAGE_SIZE,include:{Period:{include:{Campaign:{select:{status:true,startsAt:true,endsAt:true}}}}}}),
    prisma.pharmacyRankingUserPeriod.count({where}),
    prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId WHERE p.userId=${userId} AND (p.completionOrdinal IS NOT NULL OR (p.evidence='HISTORICAL_INCOMPLETE' AND (${verifiedCollection} OR ${recoveredHistoricalCollectionCondition(recovered)})))`),
    prisma.pharmacyRankingUserPeriod.aggregate({where:{userId},_min:{completionOrdinal:true},_sum:{actualDraws:true},_count:{_all:true}}),
  ])
  const current=selectPharmacyCampaign(await visibleCampaigns())
  const currentDraws=current?await prisma.pharmacyDraw.count({where:{voidedAt:null,userId,campaignId:current.id}}):0
  const records=await Promise.all(rows.map(async row=>{
    const state=readPharmacyRankingState(row.state),snapshot=readPharmacyRankingSnapshot(row.Period),progress=pharmacyRankingPublicProgress(state,snapshot)
    const recoveredTarget=recovered.find(t=>t.campaignId===row.campaignId)
    const recoveredComplete=Boolean(recoveredTarget&&recoveredTarget.badgeIds.every(id=>state.obtainedBadgeIds.includes(id)))
    const [actual,fortuneRank,blackRank]=await Promise.all([
      prisma.pharmacyDraw.aggregate({where:{voidedAt:null,userId,campaignId:row.campaignId},_count:{_all:true},_sum:{drawCost:true}}),
      recoveredComplete?prisma.$queryRaw<PeriodRow[]>(Prisma.sql`SELECT userId,score,finalRank FROM (${recoveredHistoricalFortuneRows(recovered)}) r WHERE r.campaignId=${row.campaignId} AND r.userId=${userId}`).then(r=>r[0]??null):myPeriodRow(row.campaignId,userId,'FORTUNE',Boolean(row.Period.sealedAt)),
      myPeriodRow(row.campaignId,userId,'BLACK',Boolean(row.Period.sealedAt)),
    ])
    const syncing=actual._count._all!==row.actualDraws
    return {id:row.campaignId,title:row.Period.title,coverUrl:publicImageUrl(row.Period.coverUrl),startsAt:row.Period.startsAt,endsAt:row.Period.endsAt,sealed:Boolean(row.Period.sealedAt),status:effectivePharmacyCampaignStatus(row.Period.Campaign),evidence:row.evidence,syncing,
      actualDraws:actual._count._all,cost:actual._sum.drawCost??0,freeDraws:state.freeDraws,singles:state.singles,fives:state.fives,tens:state.tens,repeatedBadgeDraws:state.repeatedBadgeDraws,distinctBadges:state.obtainedBadgeIds.length,
      firstDrawAt:state.firstDrawAt,lastDrawAt:state.lastDrawAt,completedAt:state.completedAt,completionOrdinal:state.completionOrdinal,extraDraws:state.completionOrdinal===null?null:actual._count._all-state.completionOrdinal,
      collected:recoveredTarget?recoveredTarget.badgeIds.filter(id=>state.obtainedBadgeIds.includes(id)).length:progress.collected,total:recoveredTarget?recoveredTarget.badgeIds.length:progress.total,complete:recoveredTarget?recoveredComplete:knownCollection(state,snapshot),fortuneRank:syncing?null:rowRank(fortuneRank),blackRank:syncing?null:rowRank(blackRank),fortuneScore:syncing||!fortuneRank?null:number(fortuneRank.score),blackScore:syncing||!blackRank?null:number(blackRank.score),historicalActual:Boolean(blackRank?.historicalActual)}
  }))
  return {lifetimeDraws:source._count._all,lifetimeCost:source._sum.drawCost??0,currentDraws,participated:best._count._all,completed:number(completed[0]?.n),fastest:best._min.completionOrdinal,syncing:source._count._all!==(best._sum.actualDraws??0),records,total,page,pageSize:ARCHIVE_PAGE_SIZE}
}

/** Compact main-page counts; no board or historical record scan for another account. */
export async function readRankingSummary(userId:string,campaignId:string|null){
  const [lifetimeDraws,periodDraws]=await Promise.all([prisma.pharmacyDraw.count({where:{voidedAt:null,userId}}),campaignId?prisma.pharmacyDraw.count({where:{voidedAt:null,userId,campaignId}}):Promise.resolve(0)])
  return {lifetimeDraws,periodDraws}
}
