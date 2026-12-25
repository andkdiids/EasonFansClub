import { frameRevenueMonth } from '@/lib/avatar-frame-market-rules'
import { frameHashDistance } from '@/lib/studio/frame-similarity'
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'
export const dynamic='force-dynamic'
const creator={select:{id:true,uid:true,nickname:true,username:true}}
export async function GET(request:Request){
 const guard=await requireAdmin('avatar_frame_manage');if(!guard.user)return guard.response
 const q=new URL(request.url).searchParams,view=q.get('view')||'submissions',term=(q.get('q')||'').trim().slice(0,100),status=q.get('status')||'',page=Math.min(100000,Math.max(1,Number(q.get('page'))||1)),skip=(Math.trunc(page)-1)*30,take=30
 const creatorWhere:Prisma.UserWhereInput=term?{OR:[{nickname:{contains:term}},{username:{contains:term}},...( /^\d+$/.test(term)?[{uid:Number(term)}]:[])]}:{}
 let rows:unknown[],count:number
 if(view==='submissions'){
  const where:Prisma.FrameSubmissionWhereInput={...(status?{status}:{}),...(term?{OR:[{name:{contains:term}},{Creator:creatorWhere}]}:{})}
  ;[rows,count]=await Promise.all([prisma.frameSubmission.findMany({where,orderBy:{submittedAt:'desc'},skip,take,include:{Creator:creator,FinalAsset:{select:{id:true,width:true,height:true,sha256:true,perceptualHash:true}},Project:{select:{id:true,version:true,FrameMarketProduct:{select:{activeSubmissionId:true,AvatarFrame:{select:{name:true}}}}}},ActiveProduct:{select:{id:true,listed:true,avatarFrameId:true}}}}),prisma.frameSubmission.count({where})])
  const pageRows=rows as Array<{id:string;FinalAsset:{id:string;sha256:string;perceptualHash:string|null}}>
  const recent=await prisma.frameMarketAsset.findMany({where:{purpose:'FINAL',Submissions:{some:{}}},orderBy:{createdAt:'desc'},take:1000,select:{id:true,sha256:true,perceptualHash:true,Submissions:{take:3,select:{id:true,name:true,version:true,status:true,Creator:{select:{uid:true}}}}}})
  rows=pageRows.map(row=>({...row,similarWorks:recent.filter(asset=>asset.id!==row.FinalAsset.id&&(asset.sha256===row.FinalAsset.sha256||row.FinalAsset.perceptualHash&&asset.perceptualHash&&frameHashDistance(row.FinalAsset.perceptualHash,asset.perceptualHash)<=6)).slice(0,8).flatMap(asset=>asset.Submissions.map(submission=>({...submission,exact:asset.sha256===row.FinalAsset.sha256,assetId:asset.id})))}))
 }else if(view==='versions'){
  const where={projectId:q.get('projectId')||''};[rows,count]=await Promise.all([prisma.frameSubmission.findMany({where,orderBy:{version:'desc'},skip,take}),prisma.frameSubmission.count({where})])
 }else if(view==='products'){
  const where:Prisma.FrameMarketProductWhereInput=term?{OR:[{AvatarFrame:{name:{contains:term}}},{Creator:creatorWhere}]}:{}
  ;[rows,count]=await Promise.all([prisma.frameMarketProduct.findMany({where,skip,take,orderBy:{listedAt:'desc'},include:{Creator:creator,AvatarFrame:true,_count:{select:{Exchanges:true}}}}),prisma.frameMarketProduct.count({where})])
  const pageRows=rows as Array<{projectId:string}>
  if(pageRows.length){
   const states=await prisma.$queryRaw<Array<{projectId:string;invalidDuplicate:boolean|number}>>(Prisma.sql`
    SELECT e.projectId,e.invalidDuplicate FROM FrameSalaryEligibilityEvent e
    WHERE e.projectId IN (${Prisma.join(pageRows.map(row=>row.projectId))})
      AND NOT EXISTS (SELECT 1 FROM FrameSalaryEligibilityEvent n WHERE n.projectId=e.projectId AND n.id>e.id)
   `)
   const byProject=new Map(states.map(state=>[state.projectId,Boolean(state.invalidDuplicate)]))
   rows=pageRows.map(row=>({...row,salaryInvalidDuplicate:byProject.get(row.projectId)??false}))
  }
 }else if(view==='creators'){
  const where:Prisma.UserWhereInput={...creatorWhere,FrameMarketProducts:{some:{}}}
  ;[rows,count]=await Promise.all([prisma.user.findMany({where,skip,take,select:{id:true,uid:true,nickname:true,username:true,FrameRevenueMonths:{where:{month:frameRevenueMonth(new Date())},take:1},FrameRevenueAccount:true,_count:{select:{FrameMarketProducts:true}}}}),prisma.user.count({where})])
  const authors=rows as Array<{id:string;FrameRevenueMonths:Array<{effectiveUnits:bigint;capUnits:bigint;excludedUnits:bigint}>;FrameRevenueAccount:{carryUnits:bigint;lifetimePaid:bigint}|null}>
  const ids=authors.map(author=>author.id)
  if(ids.length){
   const [products,pending,turnover,capRule]=await Promise.all([
    prisma.frameMarketProduct.groupBy({by:['creatorId','listed'],where:{creatorId:{in:ids}},_sum:{saleCount:true,renewalCount:true},_count:{_all:true}}),
    prisma.$queryRaw<Array<{creatorId:string;units:Prisma.Decimal|string}>>(Prisma.sql`SELECT m.creatorId,SUM(e.effectiveUnits) units FROM FrameRevenueEntry e JOIN FrameRevenueMonth m ON m.id=e.monthId WHERE m.creatorId IN (${Prisma.join(ids)}) AND e.settlementId IS NULL GROUP BY m.creatorId`),
    prisma.$queryRaw<Array<{creatorId:string;amount:Prisma.Decimal|string}>>(Prisma.sql`SELECT p.creatorId,SUM(x.amount) amount FROM FrameMarketExchange x JOIN FrameMarketProduct p ON p.id=x.productId WHERE p.creatorId IN (${Prisma.join(ids)}) GROUP BY p.creatorId`),
    prisma.frameMarketRule.findFirst({where:{effectiveAt:{lte:new Date()},capEffectiveMonth:{lte:frameRevenueMonth(new Date())}},orderBy:[{capEffectiveMonth:'desc'},{version:'desc'}],select:{monthlyCapUnits:true}}),
   ])
   rows=authors.map(author=>{const stats=products.filter(p=>p.creatorId===author.id),monthly=author.FrameRevenueMonths[0],cap=monthly?.capUnits??capRule?.monthlyCapUnits??BigInt(1874000),earned=monthly?.effectiveUnits??BigInt(0);return {...author,metrics:{listed:stats.filter(p=>p.listed).reduce((sum,p)=>sum+p._count._all,0),works:stats.reduce((sum,p)=>sum+p._count._all,0),sales:stats.reduce((sum,p)=>sum+(p._sum.saleCount??0),0),renewals:stats.reduce((sum,p)=>sum+(p._sum.renewalCount??0),0),turnover:String(turnover.find(p=>p.creatorId===author.id)?.amount??0),pending:String(pending.find(p=>p.creatorId===author.id)?.units??0),monthly:String(earned),remaining:String(cap>earned?cap-earned:BigInt(0)),excluded:String(monthly?.excludedUnits??BigInt(0)),carry:String(author.FrameRevenueAccount?.carryUnits??BigInt(0)),paid:String(author.FrameRevenueAccount?.lifetimePaid??BigInt(0))}}})
  }
 }else if(view==='settlements'){
  const where:Prisma.FrameRevenueSettlementWhereInput={...(status?{status}:{}),...(term?{Creator:creatorWhere}:{})};[rows,count]=await Promise.all([prisma.frameRevenueSettlement.findMany({where,skip,take,orderBy:{weekStart:'desc'},include:{Creator:creator}}),prisma.frameRevenueSettlement.count({where})])
 }else if(view==='exchanges'){
  const where:Prisma.FrameMarketExchangeWhereInput=term?{OR:[{Buyer:creatorWhere},{Product:{Creator:creatorWhere}}]}:{};[rows,count]=await Promise.all([prisma.frameMarketExchange.findMany({where,skip,take,orderBy:{confirmedAt:'desc'},include:{Buyer:creator,Product:{select:{id:true,AvatarFrame:{select:{name:true}}}},Revenue:true}}),prisma.frameMarketExchange.count({where})])
 }else if(view==='rules'){[rows,count]=await Promise.all([prisma.frameMarketRule.findMany({orderBy:{version:'desc'},skip,take}),prisma.frameMarketRule.count()])
 }else if(view==='audit'){
  const where={action:{startsWith:'FRAME_'},...(term?{OR:[{adminId:term},{targetUserId:term}]}:{})};[rows,count]=await Promise.all([prisma.adminActionLog.findMany({where,skip,take,orderBy:{createdAt:'desc'}}),prisma.adminActionLog.count({where})])
 }else return NextResponse.json({message:'无效管理分类'},{status:400})
 return new Response(JSON.stringify({rows,count,page:Math.trunc(page),pageSize:take},(_,v)=>typeof v==='bigint'?String(v):v),{headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'}})
}
