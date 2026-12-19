import { Prisma, type PrismaClient } from '@prisma/client'
import { frameCommissionPaidForMonth } from './avatar-frame-creator-income-actual'
import { frameRevenueMonth } from './avatar-frame-market-rules'
import { FrameMarketError } from './avatar-frame-market'

export type CreatorIncomeReportKind = 'salary' | 'commission'
const WINDOW = 92 * 86_400_000
const MAX_EXPORT = 1_000
const PAGE_SIZE = 30
const dateOnly = /^\d{4}-\d{2}-\d{2}$/

export function creatorIncomeReportFilters(query: URLSearchParams, now = new Date()) {
  const kind = query.get('kind') || 'salary'
  const creator = (query.get('creator') || '').trim()
  const productId = (query.get('productId') || '').trim()
  const tier = query.get('tier') || ''
  const defaultMonth = frameRevenueMonth(now)
  const [y, m] = defaultMonth.split('-').map(Number)
  const defaultEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0,10)
  const from = query.get('from') || defaultMonth + '-01'
  const through = query.get('through') || defaultEnd
  const page = Number(query.get('page') || 1)
  const format = query.get('format') || 'json'
  if ((kind !== 'salary' && kind !== 'commission') || creator.length > 100 ||
      (productId && (kind !== 'commission' || !/^[A-Za-z0-9_-]{1,191}$/.test(productId))) ||
      (tier && (kind !== 'salary' || !/^\d{1,3}$/.test(tier) || Number(tier) > 127)) ||
      !Number.isSafeInteger(page) || page < 1 || page > 1_000 || !dateOnly.test(from) || !dateOnly.test(through) ||
      (format !== 'json' && format !== 'csv')) throw new FrameMarketError('INVALID_CREATOR_INCOME_FILTERS',400)
  const start = new Date(from+'T00:00:00+08:00'), inclusive = new Date(through+'T00:00:00+08:00')
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(inclusive.getTime()) ||
      new Date(start.getTime()+8*3_600_000).toISOString().slice(0,10)!==from ||
      new Date(inclusive.getTime()+8*3_600_000).toISOString().slice(0,10)!==through ||
      inclusive<start || inclusive.getTime()-start.getTime()>=WINDOW) throw new FrameMarketError('INVALID_CREATOR_INCOME_DATES',400)
  const uid = /^\d+$/.test(creator) ? Number(creator) : null
  if (uid !== null && (!Number.isSafeInteger(uid) || uid < 1 || uid > 2_147_483_647)) throw new FrameMarketError('INVALID_CREATOR_UID',400)
  return { kind: kind as CreatorIncomeReportKind, creator, uid, productId, tier: tier ? Number(tier) : null, from, through,
    start, end: new Date(inclusive.getTime()+86_400_000), page, format }
}

type ReportFilters = ReturnType<typeof creatorIncomeReportFilters>
type ReportRow = {
  id: string; kind: CreatorIncomeReportKind; uid: number; nickname: string;
  productId: string | null; productName: string | null; exchangeId: string | null; orderValue: number | null; basisPoints: number | null;
  period: string; month: string; earnedAt: string; paidAt: string | null; projected: string; eligible: string;
  paid: string | null; excluded: string; status: string; pointLogId: string | null; validWorks: number | null;
}
const who = { select: { uid: true, nickname: true } } as const
function units(value: bigint) { return (value/BigInt(1000)).toString()+'.'+String(value%BigInt(1000)).padStart(3,'0') }
function iso(d: Date | null){return d?.toISOString() ?? null}

export async function readCreatorIncomeReport(db: PrismaClient, filters: ReportFilters) {
 const { creator,uid,kind,productId,tier,format,page,start,end }=filters
 const person:Prisma.UserWhereInput=creator?(uid!==null?{uid}:{OR:[{nickname:{contains:creator}},{username:{contains:creator}}]}):{}
 const exportAll=format==='csv',take=exportAll?MAX_EXPORT:PAGE_SIZE,skip=exportAll?0:(page-1)*PAGE_SIZE
 const checkExport=(count:number)=>{if(exportAll&&count>MAX_EXPORT) throw new FrameMarketError('CREATOR_INCOME_EXPORT_TOO_LARGE',422)}
 let rows:ReportRow[],count:number
 if(kind==='salary'){
  const where:Prisma.FrameCreatorWeeklySalaryWhereInput={Creator:person,weekEnd:{gte:start,lt:end},...(tier!==null?{theoreticalPoints:tier}:{})}
  count=await db.frameCreatorWeeklySalary.count({where});checkExport(count)
  const salaries=await db.frameCreatorWeeklySalary.findMany({where,skip,take,orderBy:[{weekEnd:'desc'},{id:'desc'}],
   include:{Creator:who,Month:{select:{month:true}},PointLog:{select:{businessKey:true,userId:true,points:true}}}})
  rows=salaries.map(s=>{
   const correct=s.paidPoints===0 ? s.pointLogId===null : s.PointLog?.businessKey==='avatar-frame-salary:'+s.id&&s.PointLog.userId===s.creatorId&&s.PointLog.points===s.paidPoints
   return {id:s.id,kind,uid:s.Creator.uid,nickname:s.Creator.nickname||'',productId:null,productName:null,
    exchangeId:null,orderValue:null,basisPoints:null,period:s.weekStart.toISOString(),month:s.Month.month,earnedAt:s.weekEnd.toISOString(),
    paidAt:correct&&s.paidPoints>0?iso(s.settledAt):null,projected:String(s.theoreticalPoints),eligible:String(s.paidPoints),
    paid:correct?String(s.paidPoints):null,excluded:String(s.excludedPoints),status:!correct?'RECONCILIATION_REQUIRED':s.paidPoints>0?'PAID':'NOT_PAID',
    pointLogId:correct?s.pointLogId:null,validWorks:s.eligibleProjectCount}
  })
 }else{
  const where:Prisma.FrameRevenueEntryWhereInput={earnedAt:{gte:start,lt:end},Month:{Creator:person},...(productId?{Exchange:{productId}}:{})}
  count=await db.frameRevenueEntry.count({where});checkExport(count)
  const entries=await db.frameRevenueEntry.findMany({where,skip,take,orderBy:[{earnedAt:'desc'},{id:'desc'}],include:{
   Month:{include:{Creator:who}},Exchange:{select:{id:true,amount:true,productId:true,Rule:{select:{revenueBasisPoints:true}},
    Product:{select:{AvatarFrame:{select:{name:true}}}}}},
   Settlement:{select:{creatorId:true,status:true,carryBefore:true,completedAt:true,paidPoints:true,pointLogId:true,PointLog:{select:{businessKey:true,userId:true,points:true}}}},
  }})
  const ids=[...new Set(entries.flatMap(r=>r.settlementId?[r.settlementId]:[]))]
  const split=ids.length?await db.$queryRaw<Array<{id:string;earlier:Prisma.Decimal|string|bigint|null;total:Prisma.Decimal|string|bigint}>>(Prisma.sql`
    SELECT ledger.id,ledger.earlier,ledger.total FROM (
    SELECT id, SUM(effectiveUnits) OVER (PARTITION BY settlementId ORDER BY earnedAt,id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS earlier,
      SUM(effectiveUnits) OVER (PARTITION BY settlementId) AS total
    FROM FrameRevenueEntry WHERE settlementId IN (${Prisma.join(ids)})
    ) ledger WHERE ledger.id IN (${Prisma.join(entries.filter(e=>e.settlementId).map(e=>e.id))})
  `):[]
  const byId=new Map(split.map(item=>[item.id,item]))
  rows=entries.map(e=>{
   const s=e.Settlement,allocation=byId.get(e.id)
   let status='PENDING',paid:string|null=null
   if(s) {
    try {
     if(!allocation||s.creatorId!==e.Month.creatorId||s.status!=='COMPLETED'||!e.settlementId||
        (s.paidPoints===0?s.pointLogId!==null:
          s.PointLog?.businessKey!=='avatar-frame-settlement:'+e.settlementId||s.PointLog.userId!==s.creatorId||s.PointLog.points!==s.paidPoints)) throw Error('RECEIPT')
     paid=String(frameCommissionPaidForMonth({carryBefore:s.carryBefore,earlierUnits:BigInt(String(allocation.earlier??'0')),
      monthUnits:e.effectiveUnits,allUnits:BigInt(String(allocation.total)),ledgerPoints:BigInt(s.paidPoints)}))
     status='SETTLED'
    }catch{status='RECONCILIATION_REQUIRED'}
   }
   return {id:e.id,kind,uid:e.Month.Creator.uid,nickname:e.Month.Creator.nickname||'',productId:e.Exchange.productId,
    productName:e.Exchange.Product.AvatarFrame.name,exchangeId:e.Exchange.id,orderValue:e.Exchange.amount,basisPoints:e.Exchange.Rule.revenueBasisPoints,
    period:e.weekStart.toISOString(),month:e.Month.month,earnedAt:e.earnedAt.toISOString(),paidAt:status==='SETTLED'&&paid!=='0'?iso(s?.completedAt??null):null,
    projected:units(e.theoreticalUnits),eligible:units(e.effectiveUnits),paid,excluded:units(e.excludedUnits),status,
    pointLogId:status==='SETTLED'&&paid!=='0'?s?.pointLogId??null:null,validWorks:null}
  })
 }
 return {rows,count,page,pageSize:take,kind,from:filters.from,through:filters.through}
}

const csvCell=(value:unknown)=>{
 const text=value==null?'':String(value)
 // Excel/Sheets interpret formula prefixes even in quoted CSV cells.
 const safe=/^[\s\uFEFF]*[=+@-]/.test(text)?"'"+text:text
 return '"'+safe.replace(/"/g,'""')+'"'
}
export function creatorIncomeReportCsv(rows:ReportRow[]) {
 const header=['类型','UID','昵称','作品ID','作品名称','兑换订单ID','兑换金额','提成基点','结算周期起始UTC','归属月份','应计时间UTC','到账时间UTC','理论收益','有效收益','实际到账','封顶未发','发放状态','挂号费流水ID','有效作品数量']
 return '\uFEFF'+[header.map(csvCell).join(','),...rows.map(r=>[r.kind,r.uid,r.nickname,r.productId,r.productName,r.exchangeId,r.orderValue,r.basisPoints,r.period,r.month,r.earnedAt,r.paidAt,r.projected,r.eligible,r.paid,r.excluded,r.status,r.pointLogId,r.validWorks].map(csvCell).join(','))].join('\r\n')
}
