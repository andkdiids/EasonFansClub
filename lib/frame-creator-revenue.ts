import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { completedFrameRevenueWeek, frameRevenueMonth } from '@/lib/avatar-frame-market-rules'
import { FrameMarketError } from '@/lib/avatar-frame-market'
import { readFrameCreatorRevenueActual } from '@/lib/avatar-frame-creator-income-actual'
export function frameIncomeText(value:bigint){return `${value/BigInt(1000)}.${String(value%BigInt(1000)).padStart(3,'0')}`}
export async function creatorFrameRevenue(creatorId:string,input:{month?:string;productId?:string;page?:number;date?:string;productPage?:number;settlementPage?:number}={},now=new Date()){
 const month=input.month||frameRevenueMonth(now)
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new FrameMarketError('INVALID_REVENUE_MONTH',400)
 const settlementPage=Number.isSafeInteger(input.settlementPage)&&input.settlementPage!>0?Math.min(100000,input.settlementPage!):1
 const productPage=Number.isSafeInteger(input.productPage)&&input.productPage!>0?input.productPage!:1
 const page=Number.isSafeInteger(input.page)&&input.page!>0?input.page!:1,take=30
 let earnedAt:Prisma.DateTimeFilter|undefined
 if(input.date){if(!/^\d{4}-\d{2}-\d{2}$/.test(input.date))throw new FrameMarketError('INVALID_REVENUE_DATE',400);const start=new Date(input.date+'T00:00:00+08:00');if(!Number.isFinite(start.getTime())||new Date(start.getTime()+8*3600000).toISOString().slice(0,10)!==input.date)throw new FrameMarketError('INVALID_REVENUE_DATE',400);earnedAt={gte:start,lt:new Date(start.getTime()+86400000)}}
 const where:Prisma.FrameRevenueEntryWhereInput={Month:{creatorId,month},...(input.productId?{Exchange:{productId:input.productId}}:{}),...(earnedAt?{earnedAt}:{})}
 const weekStart=completedFrameRevenueWeek(now).end
 const [monthly,capRule,account,pending,thisWeek,products,totals,entries,count,settlements,daily,settlementCount]=await Promise.all([
  prisma.frameRevenueMonth.findUnique({where:{creatorId_month:{creatorId,month}}}),
  prisma.frameMarketRule.findFirst({where:{capEffectiveMonth:{lte:month},effectiveAt:{lte:now}},orderBy:[{capEffectiveMonth:'desc'},{effectiveAt:'desc'},{version:'desc'}],select:{monthlyCapUnits:true}}),
  prisma.frameRevenueAccount.findUnique({where:{creatorId}}),
  prisma.frameRevenueEntry.aggregate({where:{Month:{creatorId},settlementId:null},_sum:{effectiveUnits:true}}),
  prisma.frameRevenueEntry.aggregate({where:{Month:{creatorId},settlementId:null,weekStart},_sum:{effectiveUnits:true}}),
  prisma.frameMarketProduct.findMany({where:{creatorId},select:{id:true,listed:true,saleCount:true,renewalCount:true,AvatarFrame:{select:{name:true,imageUrl:true}},ActiveSubmission:{select:{status:true}}},orderBy:[{listedAt:'desc'},{id:'desc'}],take:30,skip:(productPage-1)*30}),
  prisma.frameMarketProduct.aggregate({where:{creatorId},_sum:{saleCount:true,renewalCount:true},_count:{_all:true}}),
  prisma.frameRevenueEntry.findMany({where,orderBy:[{earnedAt:'desc'},{id:'desc'}],skip:(page-1)*take,take,include:{Exchange:{select:{amount:true,durationDays:true,renewal:true,productId:true,Product:{select:{AvatarFrame:{select:{name:true}}}}}}}}),
  prisma.frameRevenueEntry.count({where}),
  prisma.frameRevenueSettlement.findMany({where:{creatorId},orderBy:{weekStart:'desc'},take:30,skip:(settlementPage-1)*30}),
  prisma.$queryRaw<Array<{day:Date;units:Prisma.Decimal|bigint|string}>>`SELECT DATE(DATE_ADD(e.earnedAt,INTERVAL 8 HOUR)) day,SUM(e.effectiveUnits) units FROM FrameRevenueEntry e JOIN FrameRevenueMonth m ON m.id=e.monthId WHERE m.creatorId=${creatorId} AND m.month=${month} GROUP BY DATE(DATE_ADD(e.earnedAt,INTERVAL 8 HOUR)) ORDER BY day`,
  prisma.frameRevenueSettlement.count({where:{creatorId}}),
 ])
 const cap=monthly?.capUnits??capRule?.monthlyCapUnits??BigInt(1874000),earned=monthly?.effectiveUnits??BigInt(0)
 const pageIds=products.map(p=>p.id)
 const [listedCount,actual,workIncome]=await Promise.all([
  prisma.frameMarketProduct.count({where:{creatorId,listed:true,violationDisabled:false}}),
  readFrameCreatorRevenueActual(prisma,creatorId,month,now),
  pageIds.length?prisma.$queryRaw<Array<{productId:string;monthExchanges:bigint;monthUnits:Prisma.Decimal;allUnits:Prisma.Decimal}>>(Prisma.sql`
   SELECT x.productId,
    SUM(CASE WHEN m.month=${month} THEN 1 ELSE 0 END) AS monthExchanges,
    SUM(CASE WHEN m.month=${month} THEN e.effectiveUnits ELSE 0 END) AS monthUnits,
    SUM(e.effectiveUnits) AS allUnits
   FROM FrameMarketExchange x JOIN FrameRevenueEntry e ON e.exchangeId=x.id JOIN FrameRevenueMonth m ON m.id=e.monthId
   WHERE x.productId IN (${Prisma.join(pageIds)}) AND m.creatorId=${creatorId}
   GROUP BY x.productId
  `):[],
 ])
 const earningsByProduct=new Map(workIncome.map(row=>[row.productId,row]))
 return {month,settlementPage,settlementCount,actual,summary:{effective:frameIncomeText(earned),cap:frameIncomeText(cap),remaining:frameIncomeText(cap>earned?cap-earned:BigInt(0)),theoretical:frameIncomeText(monthly?.theoreticalUnits??BigInt(0)),excluded:frameIncomeText(monthly?.excludedUnits??BigInt(0)),progress:cap>BigInt(0)?Math.min(100,Number(earned)*100/Number(cap)):100,thisWeekPending:frameIncomeText(thisWeek._sum.effectiveUnits??BigInt(0)),totalPending:frameIncomeText(pending._sum.effectiveUnits??BigInt(0)),lifetimePaid:String((account?.lifetimePaid??BigInt(0))+BigInt(actual.lifetimeSalaryPaid)),carry:frameIncomeText(account?.carryUnits??BigInt(0)),sales:totals._sum.saleCount??0,renewals:totals._sum.renewalCount??0,listedCount},productPage,productPageSize:30,productCount:totals._count._all,products:products.map(p=>{const income=earningsByProduct.get(p.id);return {id:p.id,name:p.AvatarFrame.name,imageUrl:p.AvatarFrame.imageUrl,reviewStatus:p.ActiveSubmission.status,listed:p.listed,sales:p.saleCount,renewals:p.renewalCount,monthExchanges:Number(income?.monthExchanges??0),monthCommission:frameIncomeText(BigInt(String(income?.monthUnits??0))),lifetimeCommission:frameIncomeText(BigInt(String(income?.allUnits??0)))}}),daily:daily.map(d=>({date:d.day.toISOString().slice(0,10),effective:frameIncomeText(BigInt(String(d.units)))})),entries:entries.map(e=>({id:e.id,exchangeId:e.exchangeId,name:e.Exchange.Product.AvatarFrame.name,productId:e.Exchange.productId,earnedAt:e.earnedAt.toISOString(),month,amount:e.Exchange.amount,durationDays:e.Exchange.durationDays,renewal:e.Exchange.renewal,theoretical:frameIncomeText(e.theoreticalUnits),effective:frameIncomeText(e.effectiveUnits),excluded:frameIncomeText(e.excludedUnits),status:e.settlementId?'SETTLED':'PENDING'})),count,page,pageSize:take,settlements:settlements.map(s=>({id:s.id,weekStart:s.weekStart.toISOString(),weekEnd:s.weekEnd.toISOString(),status:s.status,sales:s.effectiveExchangeCount,effective:frameIncomeText(s.effectiveUnits),paid:s.paidPoints,carryBefore:frameIncomeText(s.carryBefore),carryAfter:frameIncomeText(s.carryAfter),attempts:s.attempts,error:s.status==='FAILED'?'结算暂未完成，系统将安全重试。':null,completedAt:s.completedAt?.toISOString()??null}))}
}
