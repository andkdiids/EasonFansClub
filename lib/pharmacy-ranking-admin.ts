import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { readPharmacyRankingSnapshot } from '@/lib/pharmacy-ranking-projection'

import {effectivePeriodRows,effectiveScore,verifiedCollection} from '@/lib/pharmacy-ranking-effective'

const CACHE_MS=20_000
const statsCache=new Map<string,{expires:number;result:Promise<unknown>}>()
const PAGE_SIZE=100
const EXPORT_LIMIT=25_000
function n(v:unknown){const value=Number(v??0);if(!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER)throw Error('RANKING_STATS_OUT_OF_RANGE');return value}
function optional(v:unknown){return v===null||v===undefined?null:n(v)}
function wherePeriod(id:string|null,alias:string){return id?Prisma.sql`WHERE ${Prisma.raw(alias)}.campaignId=${id}`:Prisma.empty}
type Aggregate={draws:unknown;participants:unknown;cost:unknown;free:unknown;periodParticipants:unknown;complete:unknown;incomplete:unknown;unknown:unknown;singles:unknown;fives:unknown;tens:unknown;extra:unknown;minComplete:unknown;maxComplete:unknown;averageComplete:unknown}

/** Uses the original committed source for the financial/count metrics and verifies projection totals before reporting collection metrics. */
export async function readAdminRankingStats(campaignId:string|null){
  const key=campaignId??'all',present=statsCache.get(key),now=Date.now()
  if(present&&present.expires>now)return present.result
  if(statsCache.size>=24){const first=statsCache.keys().next().value;if(first)statsCache.delete(first)}
  const result=(async()=>{
    if(campaignId&&!await prisma.pharmacyCampaign.findUnique({where:{id:campaignId},select:{id:true}}))return null
    const drawWhere=Prisma.sql`WHERE d.voidedAt IS NULL ${campaignId?Prisma.sql`AND d.campaignId=${campaignId}`:Prisma.empty}`,projectionWhere=wherePeriod(campaignId,'p')
    const [source,projection,median,badges,periods,frozen]=await Promise.all([
      prisma.$queryRaw<Aggregate[]>(Prisma.sql`SELECT COUNT(*) draws,COUNT(DISTINCT d.userId) participants,COALESCE(SUM(d.drawCost),0) cost,COALESCE(SUM(d.drawCost=0),0) free FROM PharmacyDraw d ${drawWhere}`),
      prisma.$queryRaw<Aggregate[]>(Prisma.sql`SELECT COALESCE(SUM(p.actualDraws),0) draws,COUNT(DISTINCT p.userId) participants,COUNT(*) periodParticipants,COALESCE(SUM(p.cost),0) cost,COALESCE(SUM(p.completionOrdinal IS NOT NULL OR (p.evidence='HISTORICAL_INCOMPLETE' AND ${verifiedCollection})),0) complete,COALESCE(SUM((p.evidence='VERIFIED' AND p.completionOrdinal IS NULL) OR (p.evidence='HISTORICAL_INCOMPLETE' AND rp.targetEvidence='VERIFIED' AND NOT (${verifiedCollection}))),0) incomplete,COALESCE(SUM(p.evidence<>'VERIFIED' AND rp.targetEvidence<>'VERIFIED'),0) unknown,COALESCE(SUM(CAST(JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.singles')) AS UNSIGNED)),0) singles,COALESCE(SUM(CAST(JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.fives')) AS UNSIGNED)),0) fives,COALESCE(SUM(CAST(JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.tens')) AS UNSIGNED)),0) tens,COALESCE(SUM(IF(p.completionOrdinal IS NULL,0,p.actualDraws-p.completionOrdinal)),0) extra,MIN(IF(p.evidence='VERIFIED',p.completionOrdinal,NULL)) minComplete,MAX(IF(p.evidence='VERIFIED',p.completionOrdinal,NULL)) maxComplete,AVG(IF(p.evidence='VERIFIED',p.completionOrdinal,NULL)) averageComplete FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId ${projectionWhere}`),
      prisma.$queryRaw<{median:unknown}[]>(Prisma.sql`SELECT AVG(ordered.completionOrdinal) median FROM (SELECT p.completionOrdinal,ROW_NUMBER() OVER(ORDER BY p.completionOrdinal) rn,COUNT(*) OVER() total FROM PharmacyRankingUserPeriod p WHERE p.completionOrdinal IS NOT NULL AND p.evidence='VERIFIED' ${campaignId?Prisma.sql`AND p.campaignId=${campaignId}`:Prisma.empty}) ordered WHERE ordered.rn IN (FLOOR((ordered.total+1)/2),FLOOR((ordered.total+2)/2))`),
      prisma.$queryRaw<{badgeId:string;name:string|null;awards:unknown;owners:unknown;newBadges:unknown;duplicates:unknown}[]>(Prisma.sql`SELECT d.badgeId,MAX(d.badgeName) name,COUNT(*) awards,COUNT(DISTINCT d.userId) owners,SUM(d.isNewBadge) newBadges,SUM(d.isDuplicate) duplicates FROM PharmacyDraw d WHERE d.voidedAt IS NULL AND d.prizeType='BADGE' AND d.badgeId IS NOT NULL ${campaignId?Prisma.sql`AND d.campaignId=${campaignId}`:Prisma.empty} GROUP BY d.badgeId ORDER BY awards DESC,d.badgeId`),
      prisma.pharmacyCampaign.findMany({select:{id:true,title:true,startsAt:true,endsAt:true,status:true},orderBy:{createdAt:'desc'},take:1000}),
      prisma.pharmacyRankingPeriod.findMany({where:campaignId?{campaignId}:{},select:{campaignId:true,targets:true,targetEvidence:true,backfillComplete:true,sealedAt:true}}),
    ])
    const src=source[0],proj=projection[0],reconciled=n(src?.draws)===n(proj?.draws)&&n(src?.cost)===n(proj?.cost)&&frozen.every(p=>p.backfillComplete)
    const targetIds=[...new Set(frozen.flatMap(period=>readPharmacyRankingSnapshot(period).targets.map(t=>t.badgeId)))]
    const ids=[...new Set([...targetIds,...badges.map(b=>b.badgeId)])]
    const [badgeNames,editions,slots]=await Promise.all([
      prisma.badge.findMany({where:{id:{in:ids}},select:{id:true,name:true}}),
      prisma.badgeSerialEdition.findMany({where:{badgeId:{in:ids},enabled:true,kind:'LIMITED'},select:{badgeId:true,total:true}}),
      prisma.badgeSerialSlot.groupBy({by:['badgeId'],where:{badgeId:{in:ids}},_count:{_all:true}}),
    ])
    const nameMap=new Map(badgeNames.map(b=>[b.id,b.name])),awardsMap=new Map(badges.map(b=>[b.badgeId,b])),slotMap=new Map(slots.map(row=>[row.badgeId,row._count._all])),editionMap=new Map(editions.map(row=>[row.badgeId,row.total]))
    const badgeStats=ids.map(id=>{const row=awardsMap.get(id),total=editionMap.get(id);return {badgeId:id,name:row?.name??nameMap.get(id)??'歷史勳章',awards:n(row?.awards),owners:n(row?.owners),newBadges:n(row?.newBadges),duplicates:n(row?.duplicates),remaining:total===null||total===undefined?null:Math.max(0,total-(slotMap.get(id)??0)),target:targetIds.includes(id)}}).sort((a,b)=>b.awards-a.awards||a.name.localeCompare(b.name))
    const draws=n(src?.draws),participants=n(src?.participants),complete=n(proj?.complete),incomplete=n(proj?.incomplete),unknown=n(proj?.unknown),operations=n(proj?.singles)+n(proj?.fives)+n(proj?.tens)
    return {periods,campaignId,reconciled,draws,participants,averageDraws:participants?draws/participants:0,cost:n(src?.cost),free:n(src?.free),periodParticipants:n(proj?.periodParticipants),complete,incomplete,unknown,completionRate:complete+incomplete?complete/(complete+incomplete):null,
      singles:n(proj?.singles),fives:n(proj?.fives),tens:n(proj?.tens),operations,extra:n(proj?.extra),minComplete:optional(proj?.minComplete),maxComplete:optional(proj?.maxComplete),averageComplete:optional(proj?.averageComplete),medianComplete:optional(median[0]?.median),badgeStats,
      exhaustedTargetWarning:incomplete>0&&badgeStats.some(b=>b.target&&b.remaining===0),comparison:await prisma.$queryRaw<{campaignId:string;participants:unknown;draws:unknown;cost:unknown}[]>`SELECT d.campaignId,COUNT(DISTINCT d.userId) participants,COUNT(*) draws,COALESCE(SUM(d.drawCost),0) cost FROM PharmacyDraw d WHERE d.voidedAt IS NULL GROUP BY d.campaignId`.then(rows=>rows.map(r=>({campaignId:r.campaignId,participants:n(r.participants),draws:n(r.draws),cost:n(r.cost)})))}
  })().catch(error=>{statsCache.delete(key);throw error})
  statsCache.set(key,{expires:now+CACHE_MS,result});return result
}

export type AdminRankingKind='ALL'|'FORTUNE'|'BLACK'
export async function readAdminRankingParticipants(input:{campaignId:string|null;kind:AdminRankingKind;search:string;page:number;exportAll?:boolean}){
  if(input.kind!=='ALL'&&!input.campaignId)throw Error('RANKING_PERIOD_REQUIRED')
  if(input.campaignId&&!await prisma.pharmacyCampaign.findUnique({where:{id:input.campaignId},select:{id:true}}))return null
  const search=input.search.trim().slice(0,64),uid=/^\d+$/.test(search)?Number(search):null
  const filter=search?Prisma.sql`WHERE (u.nickname LIKE CONCAT('%',${search},'%') OR u.id=${search} ${uid!==null&&Number.isSafeInteger(uid)&&uid<=2147483647?Prisma.sql`OR u.uid=${uid}`:Prisma.empty})`:Prisma.empty
  const scoped=input.campaignId?Prisma.sql`WHERE p.campaignId=${input.campaignId}`:Prisma.empty
  const projection=Prisma.sql`p.campaignId,p.userId,p.actualDraws,p.cost,p.completionOrdinal,p.collected,p.evidence,p.firstDrawAt,p.lastDrawAt,${effectiveScore('FORTUNE')} fortuneScore,${effectiveScore('BLACK')} blackScore`
  const ranked=input.kind==='ALL'?Prisma.sql`SELECT ${projection},NULL AS finalRank,NULL AS score FROM PharmacyRankingUserPeriod p JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId ${scoped}`:Prisma.sql`SELECT ${projection},effective.finalRank,effective.score FROM (${effectivePeriodRows(input.kind,input.campaignId)}) effective JOIN PharmacyRankingUserPeriod p ON p.campaignId=effective.campaignId AND p.userId=effective.userId JOIN PharmacyRankingPeriod rp ON rp.campaignId=p.campaignId`
  const [total]=await prisma.$queryRaw<{n:bigint}[]>(Prisma.sql`SELECT COUNT(*) n FROM (${ranked}) ranked JOIN User u ON u.id=ranked.userId ${filter}`)
  const count=n(total?.n)
  if(input.exportAll&&count>EXPORT_LIMIT)throw Error('RANKING_EXPORT_SELECT_PERIOD')
  const rows=await prisma.$queryRaw<{campaignId:string;title:string;uid:number;nickname:string;actualDraws:number;cost:bigint;completionOrdinal:number|null;collected:number;evidence:string;blackScore:number|null;fortuneScore:number|null;finalRank:bigint|null;score:number|null;firstDrawAt:Date|null;lastDrawAt:Date|null}[]>(Prisma.sql`SELECT ranked.campaignId,period.title,u.uid,u.nickname,ranked.actualDraws,ranked.cost,ranked.completionOrdinal,ranked.collected,ranked.evidence,ranked.blackScore,ranked.fortuneScore,ranked.finalRank,ranked.score,ranked.firstDrawAt,ranked.lastDrawAt FROM (${ranked}) ranked JOIN User u ON u.id=ranked.userId JOIN PharmacyRankingPeriod period ON period.campaignId=ranked.campaignId ${filter} ORDER BY ${input.kind==='ALL'?Prisma.sql`ranked.lastDrawAt DESC`:Prisma.sql`ranked.finalRank ASC`},u.uid,ranked.campaignId LIMIT ${input.exportAll?EXPORT_LIMIT:PAGE_SIZE} OFFSET ${input.exportAll?0:(input.page-1)*PAGE_SIZE}`)
  return {total:count,page:input.page,pageSize:PAGE_SIZE,rows:rows.map(row=>({...row,cost:n(row.cost),score:optional(row.score),fortuneScore:optional(row.fortuneScore),blackScore:optional(row.blackScore),rank:optional(row.finalRank),finalRank:undefined}))}
}

function csvCell(value:unknown){let str=value===null||value===undefined?'':value instanceof Date?value.toISOString():String(value);if(/^[\s]*[=+\-@]|^[\t\r\n]/.test(str))str="'"+str;return '"'+str.replace(/"/g,'""')+'"'}
export function rankingParticipantsCsv(rows:NonNullable<Awaited<ReturnType<typeof readAdminRankingParticipants>>>['rows']){
  return '\uFEFF'+[['期數','UID','暱稱','實際執藥','消耗掛號費','首次集齊','收藏進度','證據','幸災樂禍成績','黑面成績','榜單名次','首次執藥','最近執藥'],...rows.map(row=>[row.title,row.uid,row.nickname,row.actualDraws,row.cost,row.completionOrdinal??'未集齊或資料不完整',row.collected,row.evidence,row.fortuneScore,row.blackScore,row.rank,row.firstDrawAt,row.lastDrawAt])].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'
}
