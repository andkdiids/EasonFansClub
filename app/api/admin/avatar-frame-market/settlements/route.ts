import { NextResponse } from 'next/server'
import { requireAdmin,rejectInvalidRequestOrigin } from '@/lib/security'
import { readFrameJson } from '@/lib/studio/frame-request'
import { prisma } from '@/lib/prisma'
import { settleFrameCreator } from '@/lib/avatar-frame-settlement'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireAdmin('avatar_frame_manage');if(!guard.user)return guard.response
 try{
  const body=await readFrameJson(request);if(typeof body.settlementId!=='string'||typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>500)return NextResponse.json({message:'请填写结算记录和重试原因'},{status:400})
  const run=await prisma.frameRevenueSettlement.findUnique({where:{id:body.settlementId}});if(!run)return NextResponse.json({message:'结算记录不存在'},{status:404})
  await prisma.adminActionLog.create({data:{adminId:guard.user.id,targetUserId:run.creatorId,action:'FRAME_SETTLEMENT_RETRY_REQUESTED',detail:{settlementId:run.id,reason:body.reason.trim()}}})
  const result=await settleFrameCreator(run.creatorId,run.weekStart)
  await prisma.adminActionLog.create({data:{adminId:guard.user.id,targetUserId:run.creatorId,action:'FRAME_SETTLEMENT_RETRY_COMPLETED',detail:{settlementId:run.id,duplicate:result.duplicate}}})
  return NextResponse.json({settlementId:result.run.id,status:result.run.status,duplicate:result.duplicate})
 }catch(error){return NextResponse.json({code:error instanceof FrameMarketError?error.code:'SETTLEMENT_RETRY_FAILED',message:'结算尚未完成。已保留记录，可安全重试；不会重复到账。'},{status:error instanceof FrameMarketError?error.status:503})}
}
