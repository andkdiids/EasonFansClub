import {prisma} from '@/lib/prisma'
import {deleteFromCos} from '@/lib/tencent-cos'
import {Prisma} from '@prisma/client'
const graceMs=60*60_000,opts={timeout:12_000,maxWait:3000}
const ownedKey=(resourceId:string,leaseToken:string,key:string)=>/^[A-Za-z0-9_-]{1,100}$/.test(resourceId)&&/^[A-Za-z0-9_-]{1,64}$/.test(leaseToken)&&key==='voice-comment/v1/'+resourceId+'/'+leaseToken+'.m4a'
type DeleteObject=(key:string)=>Promise<void>
/** Only deletes a database-tracked, immutable voice-attempt key after a
 * durable claim. Never delete an attached/public object or pending evidence. */
export async function cleanupOneVoiceAttempt(now=new Date(),remove:DeleteObject=deleteFromCos){
 const cutoff=new Date(now.getTime()-graceMs)
 const candidate=await prisma.voiceUploadAttempt.findFirst({where:{storageDeletedAt:null,leaseExpiresAt:{lt:cutoff},OR:[
  {state:{in:['FAILED','SUPERSEDED','PROCESSING','CLEANING']}},
  {state:'STORED',Resource:{state:'READY',expiresAt:{lte:now},replyId:null,originalReplyId:null,ReportCase:null}}
 ]},orderBy:[{leaseExpiresAt:'asc'},{id:'asc'}],select:{id:true,resourceId:true}})
 if(!candidate)return false
 const claim=await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${candidate.resourceId} FOR UPDATE`
  const row=await tx.voiceUploadAttempt.findUnique({where:{id:candidate.id},include:{Resource:{include:{ReportCase:true}}}})
  if(!row||row.storageDeletedAt||row.leaseExpiresAt>=cutoff||!ownedKey(row.resourceId,row.leaseToken,row.storageKey))return null
  const r=row.Resource
  if(r.ReportCase?.evidenceStorageKey===row.storageKey&&!r.ReportCase.evidencePurgedAt)return null
  if(r.currentAttemptId===row.id||r.storageKey===row.storageKey){
   if(r.originalReplyId||r.replyId||r.ReportCase||!['STAGED','FAILED','READY','EXPIRED'].includes(r.state))return null
   if(r.state==='READY'&&(!r.expiresAt||r.expiresAt>now))return null
   const expiration=r.state==='EXPIRED'||Boolean(r.expiresAt&&r.expiresAt<=now)
   await tx.voiceCommentResource.update({where:{id:r.id},data:{state:expiration?'EXPIRED':'FAILED',storageKey:null,sha256:null,verifiedAt:null,...(expiration?{expiresAt:null}:{})}})
  }
  await tx.voiceUploadAttempt.update({where:{id:row.id},data:{state:'CLEANING',finishedAt:now}})
  return {id:row.id,key:row.storageKey}
 },opts)
 if(!claim)return false
 await remove(claim.key)
 await prisma.voiceUploadAttempt.updateMany({where:{id:claim.id,state:'CLEANING',storageKey:claim.key,storageDeletedAt:null},data:{state:'DELETED',storageDeletedAt:new Date()}})
 return true
}
/** Keep a legitimate attached audio object if an unsuccessful/reversed
 * investigation's evidence retention expires. Only purge a revoked resource
 * when the case and exact source attempt prove exclusive ownership. */
export async function cleanupOneVoiceEvidence(now=new Date(),remove:DeleteObject=deleteFromCos){
 const candidate=await prisma.voiceReportCase.findFirst({where:{status:{not:'PENDING'},evidencePurgedAt:null,evidenceExpiresAt:{lte:now}},orderBy:[{evidenceExpiresAt:'asc'},{id:'asc'}],select:{id:true,resourceId:true}})
 if(!candidate)return false
 const claim=await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${candidate.resourceId} FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM VoiceReportCase WHERE id=${candidate.id} FOR UPDATE`
  const row=await tx.voiceReportCase.findUnique({where:{id:candidate.id},include:{Resource:true}})
  if(!row||row.status==='PENDING'||row.evidencePurgedAt||!row.evidenceExpiresAt||row.evidenceExpiresAt>now)return null
  const r=row.Resource
  if(r.state==='ATTACHED'){
   await tx.voiceReportCase.update({where:{id:row.id},data:{evidenceStorageKey:null,evidenceContext:Prisma.DbNull,evidencePurgedAt:now}})
   return {metadataOnly:true} as const
  }
  if(!['REVOKED','PURGING'].includes(r.state)||!r.currentAttemptId||!row.evidenceStorageKey||r.storageKey!==row.evidenceStorageKey||r.sha256!==row.evidenceSha256)return null
  const attempt=await tx.voiceUploadAttempt.findUnique({where:{id:r.currentAttemptId}})
  if(!attempt||attempt.resourceId!==r.id||attempt.storageKey!==row.evidenceStorageKey||attempt.verifiedSha256!==row.evidenceSha256||!ownedKey(r.id,attempt.leaseToken,attempt.storageKey))return null
  // This marker prevents a reversal or any playback from making the object
  // accessible while its private immutable bytes are physically removed.
  await tx.voiceCommentResource.update({where:{id:r.id},data:{state:'PURGING'}})
  return {caseId:row.id,resourceId:r.id,attemptId:attempt.id,key:attempt.storageKey} as const
 },opts)
 if(!claim)return false
 if('metadataOnly' in claim)return true
 await remove(claim.key)
 await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${claim.resourceId} FOR UPDATE`
  const r=await tx.voiceCommentResource.findUnique({where:{id:claim.resourceId}})
  if(r?.state!=='PURGING'||r.storageKey!==claim.key)throw Error('VOICE_EVIDENCE_PURGE_SCOPE_CHANGED')
  await tx.voiceUploadAttempt.updateMany({where:{id:claim.attemptId,resourceId:r.id,storageKey:claim.key},data:{state:'DELETED',storageDeletedAt:new Date()}})
  await tx.voiceCommentResource.update({where:{id:r.id},data:{state:'PURGED',storageKey:null,transcriptionText:null}})
  await tx.voiceReportCase.update({where:{id:claim.caseId},data:{evidenceStorageKey:null,evidenceContext:Prisma.DbNull,evidencePurgedAt:new Date()}})
 },opts)
 return true
}
