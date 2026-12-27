import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { publicImageUrl } from '@/lib/images'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { effectivePharmacyCampaignStatus, resolvePharmacyCampaigns, selectPharmacyCampaign } from '@/lib/pharmacy'
import { pharmacyRankingPublicProgress, type PharmacyRankingKind } from '@/lib/pharmacy-ranking-core'
import { readPharmacyRankingSnapshot, readPharmacyRankingState } from '@/lib/pharmacy-ranking-projection'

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
const direction=(kind:PharmacyRankingKind)=>kind==='FORTUNE'?Prisma.sql`ASC`:Prisma.sql`DESC`
const column=(kind:PharmacyRankingKind)=>kind==='FORTUNE'?Prisma.sql`fortuneScore`:Prisma.sql`blackScore`
const whereScore=(kind:PharmacyRankingKind)=>kind==='FORTUNE'?{fortuneScore:{not:null}}:{blackScore:{not:null}}

async function visibleCampaigns(){
  const campaigns=await prisma.pharmacyCampaign.findMany({where:{status:{not:'DRAFT'}},select:{id:true,title:true,visualUrl:true,startsAt:true,endsAt:true,status:true,createdAt:true},orderBy:{createdAt:'desc'},take:1000})
  return resolvePharmacyCampaigns(campaigns)
}

type PeriodRow={userId:string;score:number;rank:number|bigint;collected:number;complete:boolean|number;achievedAt:Date}
type SummaryRow={actual:bigint|number;participants:bigint|number;complete:bigint|number}
async function sharedStats(campaignId:string|null){
  return sharedRankingCache('stats:'+String(campaignId),async()=>{
    const [global]=await prisma.$queryRaw<SummaryRow[]>`SELECT COALESCE(SUM(actualDraws),0) actual,COUNT(DISTINCT userId) participants,COALESCE(SUM(completionOrdinal IS NOT NULL),0) complete FROM PharmacyRankingUserPeriod`
    const [period]=campaignId?await prisma.$queryRaw<SummaryRow[]>`SELECT COALESCE(SUM(actualDraws),0) actual,COUNT(*) participants,COALESCE(SUM(completionOrdinal IS NOT NULL),0) complete FROM PharmacyRankingUserPeriod WHERE campaignId=${campaignId}`:[]
    return {lifetimeDraws:number(global?.actual),lifetimeParticipants:number(global?.participants),periodDraws:number(period?.actual),periodParticipants:number(period?.participants),periodComplete:number(period?.complete)}
  })
}

async function periodBoard(campaignId:string,kind:PharmacyRankingKind,sealed:boolean,page:number){
  const offset=(page-1)*BOARD_PAGE_SIZE
  return sharedRankingCache(`board:${campaignId}:${kind}:${sealed}:${page}`,async()=>{
    if(sealed){const [rows,total]=await Promise.all([
      prisma.pharmacyRankingSettlement.findMany({where:{campaignId,kind},orderBy:[{rank:'asc'},{achievedAt:'asc'},{userId:'asc'}],skip:offset,take:BOARD_PAGE_SIZE,select:{userId:true,score:true,rank:true,collected:true,complete:true,achievedAt:true}}),
      prisma.pharmacyRankingSettlement.count({where:{campaignId,kind}}),
    ]);return {rows:rows as PeriodRow[],total}}
    const score=column(kind),order=direction(kind)
    const [rows,total]=await Promise.all([
      prisma.$queryRaw<PeriodRow[]>(Prisma.sql`SELECT ranked.* FROM (SELECT userId,${score} score,RANK() OVER(ORDER BY ${score} ${order}) AS \`rank\`,collected,completionOrdinal IS NOT NULL AS complete,COALESCE(completedAt,lastDrawAt) achievedAt FROM PharmacyRankingUserPeriod WHERE campaignId=${campaignId} AND evidence='VERIFIED' AND ${score} IS NOT NULL AND ${score}>0) ranked ORDER BY ranked.\`rank\`,ranked.achievedAt,ranked.userId LIMIT ${BOARD_PAGE_SIZE} OFFSET ${offset}`),
      prisma.pharmacyRankingUserPeriod.count({where:{campaignId,evidence:'VERIFIED',...whereScore(kind)}}),
    ]);return {rows,total}
  })
}

async function visibleUsers(ids:string[]){
  if(!ids.length)return new Map<string,{uid:number|null;nickname:string;avatarUrl:string|null}>()
  const users=await prisma.user.findMany({where:{id:{in:ids}},select:{id:true,uid:true,nickname:true,nicknameModerationStatus:true,isDeleted:true,avatarUrl:true,Profile:{select:{displayName:true,displayNameModerationStatus:true,avatarUrl:true}}}})
  return new Map(users.map(user=>[user.id,user.isDeleted?{uid:null,nickname:'已註銷院友',avatarUrl:null}:{uid:user.uid,nickname:getPublicUserDisplayName(user),avatarUrl:publicImageUrl(user.Profile?.avatarUrl||user.avatarUrl)}]))
}

async function myPeriodRank(campaignId:string,userId:string,kind:PharmacyRankingKind,sealed:boolean,score:number|null){
  if(score===null)return null
  if(sealed)return (await prisma.pharmacyRankingSettlement.findUnique({where:{campaignId_kind_userId:{campaignId,kind,userId}},select:{rank:true}}))?.rank??null
  const comparison=kind==='FORTUNE'?{fortuneScore:{lt:score}}:{blackScore:{gt:score}}
  return 1+await prisma.pharmacyRankingUserPeriod.count({where:{campaignId,evidence:'VERIFIED',...comparison}})
}

export async function readRankingBoard(userId:string,input:{campaignId:string|null;kind:PharmacyRankingKind;page:number}){
  const selection=await visibleCampaigns(),selected=selectPharmacyCampaign(selection,input.campaignId)
  if(input.campaignId&&!selected)return null
  const periods=selection.campaigns.map(c=>({id:c.id,title:c.title,coverUrl:publicImageUrl(c.visualUrl),startsAt:c.startsAt,endsAt:c.endsAt,status:effectivePharmacyCampaignStatus(c)}))
  if(!selected)return {periods,current:null,kind:input.kind,page:input.page,pageSize:BOARD_PAGE_SIZE,rows:[],total:0,my:null,stats:await sharedStats(null)}
  const campaignId=selected.id
  const [period,mine,actual]=await Promise.all([
    prisma.pharmacyRankingPeriod.findUnique({where:{campaignId}}),
    prisma.pharmacyRankingUserPeriod.findUnique({where:{campaignId_userId:{campaignId,userId}}}),
    prisma.pharmacyDraw.count({where:{campaignId,userId}}),
  ])
  const current={...periods.find(c=>c.id===campaignId)!,title:period?.title??selected.title,coverUrl:publicImageUrl(period?.coverUrl??selected.visualUrl),sealed:Boolean(period?.sealedAt),ready:Boolean(period?.backfillComplete),historicalIncomplete:period?.targetEvidence==='HISTORICAL_INCOMPLETE'}
  const stats=await sharedStats(campaignId)
  if(!period?.backfillComplete||current.status==='SCHEDULED')return {periods,current,kind:input.kind,page:input.page,pageSize:BOARD_PAGE_SIZE,rows:[],total:0,my:{actualDraws:actual,rank:null,score:null,complete:null,progress:null,syncing:actual>0},stats}
  const snapshot=readPharmacyRankingSnapshot(period)
  const ownState=mine?readPharmacyRankingState(mine.state):null
  const ownProgress=ownState?pharmacyRankingPublicProgress(ownState,snapshot):null
  // Public progress is omitted unless this viewer is allowed to know every hidden target.
  // No target identifiers, hidden quantities or per-user spend enter the public DTO.
  const canShowTotal=snapshot.evidence==='VERIFIED'&&(!snapshot.targets.some(t=>t.hidden)||ownProgress?.total!==null&&ownProgress?.total!==undefined)
  const board=await periodBoard(campaignId,input.kind,Boolean(period.sealedAt),input.page)
  const users=await visibleUsers(board.rows.map(r=>r.userId))
  const score=mine?(input.kind==='FORTUNE'?mine.fortuneScore:mine.blackScore):null
  const syncing=actual!==(mine?.actualDraws??0)
  const rank=syncing?null:await myPeriodRank(campaignId,userId,input.kind,Boolean(period.sealedAt),score)
  return {periods,current,kind:input.kind,page:input.page,pageSize:BOARD_PAGE_SIZE,total:board.total,stats,
    rows:board.rows.map(row=>({user:users.get(row.userId)??{uid:null,nickname:'已註銷院友',avatarUrl:null},rank:number(row.rank),score:row.score,complete:Boolean(row.complete),progress:canShowTotal?{collected:row.collected,total:snapshot.targets.length}:null})),
    my:{actualDraws:actual,rank,score:syncing?null:score,complete:ownState?.evidence==='VERIFIED'?ownState.completionOrdinal!==null:null,progress:ownProgress?{collected:ownProgress.collected,total:ownProgress.total}:null,syncing,locked:ownState?.completionOrdinal!==null&&ownState?.completionOrdinal!==undefined}}
}

type TotalRow={userId:string;points:bigint|number;rank:bigint|number;listed:bigint|number;bestRank:number;participated:bigint|number}
function historicalRankQuery(kind:PharmacyRankingKind){return Prisma.sql`SELECT scored.userId,scored.points,RANK() OVER(ORDER BY scored.points DESC) AS \`rank\`,scored.listed,scored.bestRank,(SELECT COUNT(*) FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod period ON period.campaignId=p.campaignId WHERE p.userId=scored.userId AND period.sealedAt IS NOT NULL) participated FROM (SELECT userId,SUM(points) points,COUNT(*) listed,MIN(\`rank\`) bestRank FROM PharmacyRankingSettlement WHERE kind=${kind} GROUP BY userId) scored`}
export async function readRankingHistoryTotal(userId:string,kind:PharmacyRankingKind,page:number){
  const board=await sharedRankingCache(`history:${kind}:${page}`,async()=>{
    const [rows,total]=await Promise.all([
      prisma.$queryRaw<TotalRow[]>(Prisma.sql`SELECT * FROM (${historicalRankQuery(kind)}) ranked ORDER BY ranked.\`rank\`,ranked.userId LIMIT ${BOARD_PAGE_SIZE} OFFSET ${(page-1)*BOARD_PAGE_SIZE}`),
      prisma.$queryRaw<{n:bigint}[]>`SELECT COUNT(DISTINCT userId) n FROM PharmacyRankingSettlement WHERE kind=${kind}`,
    ]);return {rows,total:number(total[0]?.n)}
  })
  const mine=await prisma.$queryRaw<TotalRow[]>(Prisma.sql`SELECT * FROM (${historicalRankQuery(kind)}) ranked WHERE ranked.userId=${userId}`)
  const users=await visibleUsers(board.rows.map(r=>r.userId))
  const dto=(r:TotalRow)=>({rank:number(r.rank),points:number(r.points),listed:number(r.listed),bestRank:r.bestRank,participated:number(r.participated)})
  return {kind,page,pageSize:BOARD_PAGE_SIZE,total:board.total,rows:board.rows.map(r=>({...dto(r),user:users.get(r.userId)??{uid:null,nickname:'已註銷院友',avatarUrl:null}})),my:mine[0]?dto(mine[0]):null,stats:await sharedStats(null)}
}

/** Own archive only: committed source controls absolute counts; projection provides ordered statistics and ranks. */
export async function readRankingArchive(userId:string,page:number,campaignId?:string|null){
  const where={userId,...(campaignId?{campaignId}:{})}
  const [source,rows,total,completed,best]=await Promise.all([
    prisma.pharmacyDraw.aggregate({where:{userId},_count:{_all:true},_sum:{drawCost:true}}),
    prisma.pharmacyRankingUserPeriod.findMany({where,orderBy:[{Period:{startsAt:'desc'}},{campaignId:'desc'}],skip:(page-1)*ARCHIVE_PAGE_SIZE,take:ARCHIVE_PAGE_SIZE,include:{Period:{include:{Campaign:{select:{status:true,startsAt:true,endsAt:true}}}}}}),
    prisma.pharmacyRankingUserPeriod.count({where}),
    prisma.pharmacyRankingUserPeriod.count({where:{userId,completionOrdinal:{not:null}}}),
    prisma.pharmacyRankingUserPeriod.aggregate({where:{userId},_min:{completionOrdinal:true},_sum:{actualDraws:true},_count:{_all:true}}),
  ])
  const current=selectPharmacyCampaign(await visibleCampaigns())
  const currentDraws=current?await prisma.pharmacyDraw.count({where:{userId,campaignId:current.id}}):0
  const records=await Promise.all(rows.map(async row=>{
    const state=readPharmacyRankingState(row.state),snapshot=readPharmacyRankingSnapshot(row.Period),progress=pharmacyRankingPublicProgress(state,snapshot)
    const [actual,fortuneRank,blackRank]=await Promise.all([
      prisma.pharmacyDraw.aggregate({where:{userId,campaignId:row.campaignId},_count:{_all:true},_sum:{drawCost:true}}),
      myPeriodRank(row.campaignId,userId,'FORTUNE',Boolean(row.Period.sealedAt),row.fortuneScore),
      myPeriodRank(row.campaignId,userId,'BLACK',Boolean(row.Period.sealedAt),row.blackScore),
    ])
    const syncing=actual._count._all!==row.actualDraws
    return {id:row.campaignId,title:row.Period.title,coverUrl:publicImageUrl(row.Period.coverUrl),startsAt:row.Period.startsAt,endsAt:row.Period.endsAt,sealed:Boolean(row.Period.sealedAt),status:effectivePharmacyCampaignStatus(row.Period.Campaign),evidence:row.evidence,syncing,
      actualDraws:actual._count._all,cost:actual._sum.drawCost??0,freeDraws:state.freeDraws,singles:state.singles,fives:state.fives,tens:state.tens,repeatedBadgeDraws:state.repeatedBadgeDraws,distinctBadges:state.obtainedBadgeIds.length,
      firstDrawAt:state.firstDrawAt,lastDrawAt:state.lastDrawAt,completedAt:state.completedAt,completionOrdinal:state.completionOrdinal,extraDraws:state.completionOrdinal===null?null:actual._count._all-state.completionOrdinal,
      collected:progress.collected,total:progress.total,complete:state.evidence==='VERIFIED'?progress.complete:null,fortuneRank:syncing?null:fortuneRank,blackRank:syncing?null:blackRank,fortuneScore:syncing?null:row.fortuneScore,blackScore:syncing?null:row.blackScore}
  }))
  return {lifetimeDraws:source._count._all,lifetimeCost:source._sum.drawCost??0,currentDraws,participated:best._count._all,completed,fastest:best._min.completionOrdinal,syncing:source._count._all!==(best._sum.actualDraws??0),records,total,page,pageSize:ARCHIVE_PAGE_SIZE}
}

/** Compact main-page counts; no board or historical record scan for another account. */
export async function readRankingSummary(userId:string,campaignId:string|null){
  const [lifetimeDraws,periodDraws]=await Promise.all([prisma.pharmacyDraw.count({where:{userId}}),campaignId?prisma.pharmacyDraw.count({where:{userId,campaignId}}):Promise.resolve(0)])
  return {lifetimeDraws,periodDraws}
}
