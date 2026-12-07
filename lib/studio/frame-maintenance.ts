import { prisma } from '@/lib/prisma'
import { deleteFromCos } from '@/lib/tencent-cos'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { reviewFrameSubmission } from '@/lib/studio/frame-review'
import { withFrameTransactionRetry } from '@/lib/avatar-frame-market'
export function isMissingFrameCosObject(error:unknown){if(!error||typeof error!=='object')return false;const row=error as {statusCode?:number;code?:string;error?:{Code?:string}};return row.statusCode===404||row.code==='NoSuchKey'||row.error?.Code==='NoSuchKey'}
/** Durable tombstones separate reference locking from network deletion; retries resume safely. */
export async function cleanupFrameAssets(options:{apply?:boolean;now?:Date}={}){
 const before=new Date((options.now??new Date()).getTime()-7*86400000)
 const candidates=await prisma.frameMarketAsset.findMany({where:{OR:[{purpose:'DELETING'},{createdAt:{lt:before},References:{none:{}},Submissions:{none:{}}}]},orderBy:{createdAt:'asc'},take:100})
 const results=[]
 for(const candidate of candidates){
  if(!/^avatar-frame-studio-private\/[a-f0-9]{24}\/[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(candidate.storageKey)){results.push({assetId:candidate.id,status:'INVALID_PRIVATE_PREFIX'});continue}
  if(!options.apply){results.push({assetId:candidate.id,status:'DRY_RUN'});continue}
  const asset=await withFrameTransactionRetry(()=>prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM User WHERE id=${candidate.ownerId} FOR UPDATE`
   await tx.$queryRaw`SELECT id FROM FrameMarketAsset WHERE id=${candidate.id} FOR UPDATE`
   const current=await tx.frameMarketAsset.findUnique({where:{id:candidate.id},include:{_count:{select:{References:true,Submissions:true}}}})
   if(!current||current._count.References||current._count.Submissions||(current.purpose!=='DELETING'&&current.createdAt>=before))return null
   return tx.frameMarketAsset.update({where:{id:current.id},data:{purpose:'DELETING'}})
  }))
  if(!asset){results.push({assetId:candidate.id,status:'RETAINED'});continue}
  try{
   try{await deleteFromCos(asset.storageKey)}catch(error){if(!isMissingFrameCosObject(error))throw error}
   await prisma.frameMarketAsset.deleteMany({where:{id:asset.id,purpose:'DELETING',References:{none:{}},Submissions:{none:{}}}})
   results.push({assetId:asset.id,status:'DELETED'})
  }catch{results.push({assetId:asset.id,status:'RETRY_PENDING'})}
 }
 return results
}
/** Only recover a reviewer-approved intent; never make a new moderation decision. */
export async function recoverFrameApprovals(){
 const pending=await prisma.frameSubmission.findMany({where:{status:'APPROVING',reviewedAt:{lt:new Date(Date.now()-60000)}},orderBy:{reviewedAt:'asc'},take:50})
 const results=[]
 for(const row of pending){
  const admin=row.reviewedById?await prisma.user.findUnique({where:{id:row.reviewedById},select:{id:true,role:true,status:true,isDeleted:true}}):null
  if(!admin||admin.status!=='ACTIVE'||admin.isDeleted||!await hasAdminPermission(admin,'avatar_frame_manage')){results.push({submissionId:row.id,status:'REVIEWER_AUTHORIZATION_REQUIRED'});continue}
  try{await reviewFrameSubmission(admin.id,row.id,'APPROVED');results.push({submissionId:row.id,status:'RECOVERED'})}catch{results.push({submissionId:row.id,status:'RETRY_PENDING'})}
 }
 return results
}
