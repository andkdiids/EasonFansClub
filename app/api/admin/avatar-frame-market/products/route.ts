import { NextResponse } from 'next/server'
import { requireAdmin,rejectInvalidRequestOrigin } from '@/lib/security'
import { prisma } from '@/lib/prisma'
export async function PATCH(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireAdmin('avatar_frame_manage');if(!guard.user)return guard.response
 const body=await request.json().catch(()=>null)
 if(!body||typeof body.productId!=='string'||typeof body.listed!=='boolean'||Object.keys(body).some(k=>!['productId','listed'].includes(k)))return NextResponse.json({code:'INVALID_PRODUCT_UPDATE'},{status:400})
 const result=await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM FrameMarketProduct WHERE id=${body.productId} FOR UPDATE`
  const product=await tx.frameMarketProduct.findUnique({where:{id:body.productId}})
  if(!product||product.violationDisabled&&body.listed)return null
  const updated=await tx.frameMarketProduct.update({where:{id:product.id},data:{listed:body.listed}})
  await tx.adminActionLog.create({data:{adminId:guard.user!.id,targetUserId:product.creatorId,action:body.listed?'FRAME_PRODUCT_LISTED':'FRAME_PRODUCT_UNLISTED',detail:{productId:product.id,before:product.listed,after:body.listed}}})
  return updated
 })
 return result?NextResponse.json({product:result}):NextResponse.json({code:'PRODUCT_MISSING_OR_VIOLATION_HELD'},{status:409})
}
