import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getCosObject, uploadToCos } from '@/lib/tencent-cos'
import { validateAvatarFramePng } from '@/lib/avatar-frame-image-validation'
import { EDITOR_FRAME_PLACEMENT } from '@/lib/studio/frame-document'
import { grantAvatarFrameWithDb } from '@/lib/avatar-frame-service'
import { upsertNotificationWithDb } from '@/lib/notification-write'
import { FrameMarketError, withFrameTransactionRetry } from '@/lib/avatar-frame-market'
import { lockFrameSalaryEligibilityWriter, recordFrameSalaryEligibility } from '@/lib/avatar-frame-creator-salary-eligibility'

export async function requireReviewAuthority(tx:Prisma.TransactionClient,adminId:string){
 const admin=await tx.user.findUnique({where:{id:adminId},select:{role:true,status:true,isDeleted:true}})
 if(!admin||admin.status!=='ACTIVE'||admin.isDeleted)throw new FrameMarketError('REVIEW_PERMISSION_REVOKED',403)
 if(admin.role==='SUPER_ADMIN')return
 if(admin.role!=='ADMIN')throw new FrameMarketError('REVIEW_PERMISSION_REVOKED',403)
 const permissions=await tx.$queryRaw<Array<{enabled:boolean|number}>>`SELECT enabled FROM AdminPermission WHERE userId=${adminId} AND permissionKey='avatar_frame_manage' FOR UPDATE`
 if(!permissions.some(p=>Boolean(p.enabled)))throw new FrameMarketError('REVIEW_PERMISSION_REVOKED',403)
}
/** A durable APPROVING state separates reviewed intent from recoverable COS publication. */
export async function reviewFrameSubmission(adminId:string,submissionId:string,decision:'APPROVED'|'REJECTED',reason='',
 { db=prisma, readAsset=getCosObject, publishAsset=uploadToCos, replacement }: {db?: typeof prisma; readAsset?: typeof getCosObject; publishAsset?: typeof uploadToCos; replacement?: { expectedActiveSubmissionId: string; preserveEffects: boolean }}={}){
 if(decision==='REJECTED'&&(!reason.trim()||reason.length>1000))throw new FrameMarketError('REJECTION_REASON_REQUIRED',400)
 const source=await db.frameSubmission.findUnique({where:{id:submissionId},select:{creatorId:true}})
 if(!source)throw new FrameMarketError('SUBMISSION_NOT_FOUND',404)
 const intent=await withFrameTransactionRetry(()=>db.$transaction(async tx=>{
  for(const id of [...new Set([source.creatorId,adminId])].sort())await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
  await requireReviewAuthority(tx,adminId)
  await tx.$queryRaw`SELECT id FROM FrameSubmission WHERE id=${submissionId} FOR UPDATE`
  const current=await tx.frameSubmission.findUniqueOrThrow({where:{id:submissionId},include:{FinalAsset:true,Project:{select:{toolSlug:true,userId:true}}}})
  if(current.Project.toolSlug!=='avatar-frame'||current.Project.userId!==current.creatorId)throw new FrameMarketError('SUBMISSION_NOT_FOUND',404)
  if(current.status==='APPROVED'){
   if(decision==='REJECTED')throw new FrameMarketError('ALREADY_REVIEWED',409)
   return current
  }
  if(current.status==='REJECTED'){
   if(decision==='REJECTED')return current
   throw new FrameMarketError('REJECTED_VERSION_MUST_BE_RESUBMITTED')
  }
  if(current.status!=='PENDING'&&current.status!=='APPROVING')throw new FrameMarketError('REVIEW_STATE_INVALID')
  if(decision==='REJECTED'){
   if(current.status==='APPROVING')throw new FrameMarketError('APPROVAL_IN_PROGRESS')
   const rejected=await tx.frameSubmission.update({where:{id:submissionId},data:{status:'REJECTED',rejectReason:reason.trim(),reviewedById:adminId,reviewedAt:new Date()},include:{FinalAsset:true}})
   await tx.studioProject.updateMany({where:{id:current.projectId,version:current.version},data:{reviewStatus:'REJECTED'}})
   await tx.adminActionLog.create({data:{adminId,targetUserId:current.creatorId,action:'FRAME_SUBMISSION_REJECTED',detail:{submissionId,reason:reason.trim()}}})
   const key=`frame-review:${submissionId}:rejected`
   await upsertNotificationWithDb(tx,{where:{recipientId_key:{recipientId:current.creatorId,key}},create:{recipientId:current.creatorId,type:'SYSTEM',key,title:'头像框投稿审核结果',content:`「${current.name}」未通过审核：${reason.trim()}`,link:`/studio/avatar-frame?project=${current.projectId}`},update:{}},{operation:'frame.review.rejected'})
   return rejected
  }
  const published = await tx.frameMarketProduct.findUnique({where:{projectId:current.projectId},select:{activeSubmissionId:true,ActiveSubmission:{select:{version:true}}}})
  if (published && (!replacement || replacement.expectedActiveSubmissionId !== published.activeSubmissionId || published.ActiveSubmission.version >= current.version)) {
    throw new FrameMarketError(replacement ? 'APPROVAL_WORK_CHANGED' : 'APPROVAL_REPLACEMENT_REQUIRED', 409)
  }
  if (!published && replacement) throw new FrameMarketError('APPROVAL_WORK_CHANGED', 409)
  if(current.FinalAsset.ownerId!==current.creatorId||current.FinalAsset.purpose!=='FINAL')throw new FrameMarketError('ASSET_OWNERSHIP_INVALID',409)
  if(!Array.isArray(current.sourceAssetIds)||current.sourceAssetIds.some(id=>typeof id!=='string'))throw new FrameMarketError('ASSET_OWNERSHIP_INVALID',409)
  const ids=[...new Set(current.sourceAssetIds as string[])]
  const sources=await tx.frameMarketAsset.count({where:{id:{in:ids},ownerId:current.creatorId,purpose:{in:['ORIGINAL','DECORATION']}}})
  if(sources!==ids.length)throw new FrameMarketError('ASSET_OWNERSHIP_INVALID',409)
  if(current.status==='APPROVING')return current
  const approving=await tx.frameSubmission.update({where:{id:submissionId},data:{status:'APPROVING',reviewedById:adminId,reviewedAt:new Date()},include:{FinalAsset:true}})
  await tx.adminActionLog.create({data:{adminId,targetUserId:current.creatorId,action:'FRAME_SUBMISSION_APPROVAL_INTENT',detail:{submissionId,version:current.version}}})
  return approving
 },{timeout:20000,maxWait:15000}))
 if(intent.status==='REJECTED')return {submission:intent,product:null}
 if(intent.status==='APPROVED')return {submission:intent,product:await db.frameMarketProduct.findUnique({where:{projectId:intent.projectId}})}
 let publicUrl:string,publicKey:string
 try{
  const bytes=await readAsset(intent.FinalAsset.storageKey)
  if(bytes.length!==intent.FinalAsset.bytes||createHash('sha256').update(bytes).digest('hex')!==intent.FinalAsset.sha256)throw new FrameMarketError('REVIEW_ASSET_CHANGED')
  await validateAvatarFramePng(bytes)
  const prefix=process.env.FRAME_MARKET_PUBLIC_PREFIX||'avatar-frames/market'
  if(!/^avatar-frames\/[a-zA-Z0-9/_-]+$/.test(prefix))throw new FrameMarketError('INVALID_PUBLIC_STORAGE_PREFIX',503)
  publicKey=`${prefix}/${intent.projectId}/${intent.id}-${intent.FinalAsset.sha256.slice(0,20)}.png`
  publicUrl=await publishAsset({key:publicKey,body:bytes,contentType:'image/png'})
 }catch(error){
  await db.adminActionLog.create({data:{adminId,targetUserId:intent.creatorId,action:'FRAME_SUBMISSION_STORAGE_RETRY_NEEDED',detail:{submissionId,error:error instanceof FrameMarketError?error.code:'COS_UNAVAILABLE'}}})
  throw new FrameMarketError('APPROVAL_STORAGE_RETRY_NEEDED',503)
 }
 return withFrameTransactionRetry(()=>db.$transaction(async tx=>{
  for(const id of [...new Set([intent.creatorId,adminId])].sort())await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
  await requireReviewAuthority(tx,adminId)
  const trackSalaryEligibility=await lockFrameSalaryEligibilityWriter(tx)
  await tx.$queryRaw`SELECT id FROM StudioProject WHERE id=${intent.projectId} FOR UPDATE`
  const current=await tx.frameSubmission.findUniqueOrThrow({where:{id:submissionId}})
  let product=await tx.frameMarketProduct.findUnique({where:{projectId:current.projectId},include:{ActiveSubmission:{select:{version:true}}}})
  if(current.status==='APPROVED')return {submission:current,product}
  if(current.status!=='APPROVING')throw new FrameMarketError('APPROVAL_STATE_CHANGED')
  // A slower older approval must never replace a newer approved version.
  if ((product && (!replacement || replacement.expectedActiveSubmissionId !== product.activeSubmissionId || product.ActiveSubmission.version >= current.version)) ||
      (!product && replacement)) throw new FrameMarketError('APPROVAL_WORK_CHANGED', 409)
  const replace = true
  if(replace){
   const frameData={name:current.name,description:current.description,imageUrl:publicUrl,storageKey:publicKey,...EDITOR_FRAME_PLACEMENT}
   if(product){
    await tx.avatarFrame.update({where:{id:product.avatarFrameId},data:{...frameData,...(replacement?.preserveEffects ? {} : {effects:Prisma.DbNull})}})
    product=await tx.frameMarketProduct.update({where:{id:product.id},data:{activeSubmissionId:current.id,listed:!product.violationDisabled&&(product.listed||product.updatedAt<=(intent.reviewedAt||new Date(0))),listedAt:new Date()},include:{ActiveSubmission:{select:{version:true}}}})
   }else{
    const frame=await tx.avatarFrame.create({data:{...frameData,defaultValidityType:'DAYS',defaultValidityDays:30}})
    product=await tx.frameMarketProduct.create({data:{projectId:current.projectId,avatarFrameId:frame.id,creatorId:current.creatorId,activeSubmissionId:current.id,listed:true},include:{ActiveSubmission:{select:{version:true}}}})
   }
  }
  if(!product)throw new FrameMarketError('APPROVAL_PRODUCT_MISSING',503)
  await grantAvatarFrameWithDb(tx,{userId:current.creatorId,avatarFrameId:product.avatarFrameId,sourceType:'CREATOR',sourceId:product.id,sourceLabel:'创作者本人作品',validityType:'PERMANENT',idempotencyScope:`creator-project:${current.projectId}`})
  const approved=await tx.frameSubmission.update({where:{id:submissionId},data:{status:'APPROVED',rejectReason:null}})
  await tx.studioProject.updateMany({where:{id:current.projectId,version:current.version},data:{reviewStatus:'APPROVED'}})
  if(replace)await recordFrameSalaryEligibility(tx,trackSalaryEligibility,{projectId:current.projectId,creatorId:current.creatorId})
  await tx.adminActionLog.create({data:{adminId,targetUserId:current.creatorId,action:'FRAME_SUBMISSION_APPROVED',detail:{submissionId,productId:product.id,version:current.version,replaced:replace,expectedActiveSubmissionId:replacement?.expectedActiveSubmissionId??null,preservedEffects:replacement?.preserveEffects??false,publicKey} as Prisma.InputJsonValue}})
  const key=`frame-review:${submissionId}:approved`
  await upsertNotificationWithDb(tx,{where:{recipientId_key:{recipientId:current.creatorId,key}},create:{recipientId:current.creatorId,type:'SYSTEM',key,title:'头像框投稿审核通过',content:product.violationDisabled?`「${current.name}」新版审核通过，违规处置仍有效，需运营独立复核解除后恢复展示。`:`「${current.name}」已通过审核并接入跳蚤市场。你已获得本人作品永久使用权。`,link:`/market/avatar-frames/${product.id}`},update:{}},{operation:'frame.review.approved'})
  return {submission:approved,product}
 },{timeout:20000,maxWait:15000}))
}
