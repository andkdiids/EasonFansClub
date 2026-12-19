import { withFrameTransactionRetry } from '@/lib/avatar-frame-market'
import { readFrameJson } from '@/lib/studio/frame-request'
import { NextResponse } from 'next/server'
import { requireAdmin,rejectInvalidRequestOrigin } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { lockFrameSalaryEligibilityWriter, recordFrameSalaryEligibility } from '@/lib/avatar-frame-creator-salary-eligibility'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireAdmin('avatar_frame_violation_manage');if(!guard.user)return guard.response
 const body=await readFrameJson(request).catch(()=>null)
 if(!body||typeof body.productId!=='string'||typeof body.disabled!=='boolean'||typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>1000)return NextResponse.json({code:'VIOLATION_REASON_REQUIRED'},{status:400})
 const source=await prisma.frameMarketProduct.findUnique({where:{id:body.productId},select:{creatorId:true}})
 if(!source)return NextResponse.json({code:'PRODUCT_NOT_FOUND'},{status:404})
 const result=await withFrameTransactionRetry(()=>prisma.$transaction(async tx=>{
  for(const id of [...new Set([guard.user!.id,source.creatorId])].sort())await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
  const trackSalaryEligibility=await lockFrameSalaryEligibilityWriter(tx)
  await tx.$queryRaw`SELECT id FROM FrameMarketProduct WHERE id=${body.productId} FOR UPDATE`
  const product=await tx.frameMarketProduct.findUnique({where:{id:body.productId}});if(!product)return null
  await tx.avatarFrame.update({where:{id:product.avatarFrameId},data:{status:body.disabled?'DISABLED':'ACTIVE'}})
  const updated=await tx.frameMarketProduct.update({where:{id:product.id},data:{violationDisabled:body.disabled,listed:false}})
  await tx.adminActionLog.create({data:{adminId:guard.user!.id,targetUserId:product.creatorId,action:body.disabled?'FRAME_VIOLATION_DISABLED':'FRAME_VIOLATION_RELEASED',detail:{productId:product.id,reason:body.reason.trim(),before:product.violationDisabled,after:body.disabled}}})
  await recordFrameSalaryEligibility(tx,trackSalaryEligibility,{projectId:product.projectId,creatorId:product.creatorId})
  return updated
 }))
 return result?NextResponse.json({product:result}):NextResponse.json({code:'PRODUCT_NOT_FOUND'},{status:404})
}
