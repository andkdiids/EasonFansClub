import type { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { FrameMarketError, withFrameTransactionRetry } from '@/lib/avatar-frame-market'
import { requireReviewAuthority } from '@/lib/studio/frame-review'
import { lockFrameSalaryEligibilityWriter, recordFrameSalaryEligibility } from '@/lib/avatar-frame-creator-salary-eligibility'

export async function setFrameSalaryInvalidDuplicate(adminId: string, input: { productId: string; invalidDuplicate: boolean; reason: string }, db: PrismaClient = prisma) {
 if(!input)throw new FrameMarketError('INVALID_FRAME_SALARY_DUPLICATE_DECISION',400)
 const { productId, invalidDuplicate, reason }=input
 if(typeof productId!=='string'||!/^[A-Za-z0-9_-]{1,191}$/.test(productId)||typeof invalidDuplicate!=='boolean'||typeof reason!=='string'||!reason.trim()||reason.length>1000) {
  throw new FrameMarketError('INVALID_FRAME_SALARY_DUPLICATE_DECISION',400)
 }
 const source=await db.frameMarketProduct.findUnique({where:{id:productId},select:{creatorId:true}})
 if(!source)throw new FrameMarketError('PRODUCT_NOT_FOUND',404)
 return withFrameTransactionRetry(()=>db.$transaction(async tx=>{
  for(const id of [...new Set([adminId,source.creatorId])].sort())await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
  await requireReviewAuthority(tx,adminId)
  if(!await lockFrameSalaryEligibilityWriter(tx))throw new FrameMarketError('FRAME_SALARY_BASELINE_NOT_READY')
  await tx.$queryRaw`SELECT id FROM FrameMarketProduct WHERE id=${productId} FOR UPDATE`
  const product=await tx.frameMarketProduct.findUnique({where:{id:productId},select:{creatorId:true,projectId:true}})
  if(!product||product.creatorId!==source.creatorId)throw new FrameMarketError('PRODUCT_CHANGED')
  const previous=await tx.frameSalaryEligibilityEvent.findFirst({where:{projectId:product.projectId},orderBy:{id:'desc'},select:{invalidDuplicate:true}})
  if((previous?.invalidDuplicate??false)===invalidDuplicate)return {invalidDuplicate,changed:false}
  await recordFrameSalaryEligibility(tx,true,{projectId:product.projectId,creatorId:product.creatorId,invalidDuplicate})
  await tx.adminActionLog.create({data:{adminId,targetUserId:product.creatorId,action:invalidDuplicate?'FRAME_CREATOR_SALARY_DUPLICATE_INVALIDATED':'FRAME_CREATOR_SALARY_DUPLICATE_RESTORED',
   detail:{productId,projectId:product.projectId,reason:reason.trim(),before:previous?.invalidDuplicate??false,after:invalidDuplicate}}})
  return {invalidDuplicate,changed:true}
 }))
}
