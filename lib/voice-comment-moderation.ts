import {createHash,createHmac,timingSafeEqual} from 'node:crypto'
import type {Prisma,VoicePermissionState} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {isAdminRole} from '@/lib/security'
import {readVoiceCommentConfig} from '@/lib/voice-comment-permission'
import {nextConfirmedVoicePenalty,type VoicePenalty} from '@/lib/voice-comment-policy'
import {getCosObject} from '@/lib/tencent-cos'
import {isVoiceIdentifier,resolveVoicePlayback,VoiceResourceError} from '@/lib/voice-comment-resource'
type Db=Prisma.TransactionClient
type Actor={id:string;role:string}
const txOpts={isolationLevel:'ReadCommitted' as const,timeout:20_000,maxWait:5_000},DAY=86_400_000,PREVIEW_MS=180_000
export const voiceReportReasons=['ABUSE','SEXUAL','SPAM','HARASSMENT','PRIVACY','OTHER'] as const
const limitedText=(value:unknown,max:number)=>typeof value==='string'?value.trim().slice(0,max):''
function reviewError(code:string,status=409):never{throw new VoiceResourceError(code,status)}
async function notify(tx:Db,recipientId:string,dedupeKey:string,eventType:string,payload:Prisma.InputJsonValue){
 await tx.voiceNoticeOutbox.upsert({where:{dedupeKey},create:{dedupeKey,recipientId,eventType,payload},update:{}})
}
async function reportNotices(tx:Db,caseId:string,reporters:readonly {reporterId:string}[],suffix:string,eventType:string){
 for(let i=0;i<reporters.length;i+=500)await tx.voiceNoticeOutbox.createMany({data:reporters.slice(i,i+500).map(({reporterId})=>({dedupeKey:'voice:'+suffix+':'+caseId+':'+reporterId,recipientId:reporterId,eventType,payload:{caseId}})),skipDuplicates:true})
}
export async function assertFreshVoiceAdmin(tx:Db,actor:Actor,key:'voice_review'|'voice_manage',superOnly=false){
 const current=await tx.user.findUnique({where:{id:actor.id},select:{role:true,status:true,isDeleted:true}})
 if(!current||current.status!=='ACTIVE'||current.isDeleted||!isAdminRole(current.role)||superOnly&&current.role!=='SUPER_ADMIN')reviewError('VOICE_ADMIN_FORBIDDEN',403)
 if(current.role!=='SUPER_ADMIN'&&!await tx.adminPermission.findUnique({where:{userId_permissionKey:{userId:actor.id,permissionKey:key}},select:{enabled:true}}).then(x=>x?.enabled))reviewError('VOICE_ADMIN_FORBIDDEN',403)
}
async function lockUsers(tx:Db,ids:string[]){
 for(const id of [...new Set(ids)].sort())await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
}
function runtime(){if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')reviewError('VOICE_COMMENT_DISABLED',404)}
export async function submitVoiceReport(actor:Actor,resourceId:string,reason:unknown,description:unknown){
 runtime()
 if(!isVoiceIdentifier(resourceId)||typeof reason!=='string'||!(voiceReportReasons as readonly string[]).includes(reason)||typeof description==='string'&&description.length>1000)reviewError('VOICE_REPORT_INVALID',400)
 const initial=await resolveVoicePlayback(resourceId,actor)
 return prisma.$transaction(async tx=>{
  const now=new Date(),cfg=await readVoiceCommentConfig(tx);if(!cfg.policy.reportEnabled)reviewError('VOICE_REPORT_DISABLED',404)
  await tx.$queryRaw`SELECT id FROM Post WHERE id=${initial.postId} FOR UPDATE`
  const initialResource=await tx.voiceCommentResource.findUnique({where:{id:resourceId},select:{ownerId:true}})
  if(!initialResource)reviewError('VOICE_RESOURCE_NOT_FOUND',404)
  await lockUsers(tx,[actor.id,initialResource.ownerId])
  await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${resourceId} FOR UPDATE`
  const live=await resolveVoicePlayback(resourceId,actor,tx)
  if(initialResource.ownerId===actor.id)reviewError('VOICE_REPORT_SELF',400)
  if(!await tx.user.findFirst({where:{id:actor.id,status:'ACTIVE',isDeleted:false},select:{id:true}}))reviewError('VOICE_REPORT_FORBIDDEN',403)
  const resource=await tx.voiceCommentResource.findUniqueOrThrow({where:{id:resourceId},select:{ownerId:true,replyId:true,originalReplyId:true,durationMs:true,mimeType:true}})
  if(!resource.replyId||resource.replyId!==resource.originalReplyId)reviewError('VOICE_RESOURCE_NOT_FOUND',404)
  const reply=await tx.reply.findUniqueOrThrow({where:{id:resource.replyId},select:{id:true,content:true,parentId:true,createdAt:true,User:{select:{uid:true}},Post:{select:{title:true}}}})
  const row=await tx.voiceReportCase.upsert({where:{resourceId},create:{resourceId,originalReplyId:reply.id,originalPostId:live.postId,subjectUserId:resource.ownerId,subjectUid:reply.User.uid,evidenceStorageKey:live.storageKey,evidenceSha256:live.sha256,evidenceContext:{postTitle:reply.Post.title.slice(0,300),replyText:reply.content.slice(0,4000),parentId:reply.parentId,replyCreatedAt:reply.createdAt.toISOString(),durationMs:resource.durationMs,mimeType:resource.mimeType},evidenceExpiresAt:new Date(now.getTime()+cfg.policy.evidenceRetentionDays*DAY)},update:{}})
  const prior=await tx.voiceReport.findUnique({where:{caseId_reporterId:{caseId:row.id,reporterId:actor.id}}})
  if(prior)return {accepted:true,alreadyReported:true}
  if(row.status!=='PENDING')return {accepted:true,alreadyReviewed:true}
  await tx.voiceReport.create({data:{caseId:row.id,reporterId:actor.id,reasonCode:reason,description:limitedText(description,1000)||null}})
  await tx.voiceReportCase.update({where:{id:row.id},data:{reportCount:{increment:1},lastReportedAt:now}})
  await notify(tx,actor.id,'voice:report:'+row.id+':'+actor.id,'VOICE_REPORT_SUBMITTED',{caseId:row.id})
  return {accepted:true}
 },txOpts)
}
function stateView(row:VoicePermissionState){return {effectiveCount:row.effectiveViolationCount,counterEpoch:row.counterEpoch,ordinal:row.restrictionOrdinal,permanent:row.penaltyPermanent,startsAt:row.penaltyStartsAt?.toISOString()??null,endsAt:row.penaltyEndsAt?.toISOString()??null,currentSeconds:row.currentSeconds}}
function activePenalty(row:VoicePermissionState,now:Date):VoicePenalty|null{
 if(!row.penaltyStartsAt||!row.penaltyPermanent&&(!row.penaltyEndsAt||row.penaltyEndsAt<=now))return null
 return {permanent:row.penaltyPermanent,startsAt:row.penaltyStartsAt,endsAt:row.penaltyEndsAt,confirmedCount:row.effectiveViolationCount}
}
type Decision='PREVIEW'|'CONFIRM'|'DISMISS'|'HIDE'
function previewKey(){const secret=process.env.VOICE_REVIEW_PREVIEW_SECRET||process.env.JWT_SECRET;if(!secret||secret.length<24)reviewError('VOICE_REVIEW_PREVIEW_UNAVAILABLE',503);return secret}
function signature(material:unknown,millis:number){return createHmac('sha256',previewKey()).update(JSON.stringify({v:1,millis,material})).digest('hex')}
function previewToken(material:unknown,now:Date){const millis=now.getTime();return millis+'.'+signature(material,millis)}
function validToken(token:unknown,material:unknown,now:Date){
 if(typeof token!=='string'||!/^\d{13}\.[a-f0-9]{64}$/.test(token))return false
 const [time,hash]=token.split('.'),ms=Number(time)
 return ms<=now.getTime()&&now.getTime()-ms<=PREVIEW_MS&&timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(signature(material,ms),'hex'))
}
export async function decideVoiceReport(actor:Actor,caseId:string,action:Decision,reasonValue?:unknown,token?:unknown,verifyEvidence:(actor:Actor,caseId:string)=>Promise<Buffer>=readVoiceEvidence){
 runtime()
 if(!isVoiceIdentifier(caseId)||!['PREVIEW','CONFIRM','DISMISS','HIDE'].includes(action))reviewError('VOICE_REVIEW_INVALID',400)
 const reason=limitedText(reasonValue,1000)
 if(!reason||typeof reasonValue!=='string'||reasonValue.length>1000)reviewError('VOICE_REVIEW_REASON_REQUIRED',400)
 const scope=await prisma.voiceReportCase.findUnique({where:{id:caseId},select:{originalPostId:true,subjectUserId:true,resourceId:true,status:true,evidenceSha256:true}})
 if(!scope)reviewError('VOICE_REPORT_NOT_FOUND',404)
 const verifiedEvidenceSha=scope.status==='PENDING'&&(action==='PREVIEW'||action==='CONFIRM')?createHash('sha256').update(await verifyEvidence(actor,caseId)).digest('hex'):null
 if(verifiedEvidenceSha&&verifiedEvidenceSha!==scope.evidenceSha256)reviewError('VOICE_EVIDENCE_INTEGRITY_FAILED',503)
 return prisma.$transaction(async tx=>{
  const now=new Date()
  await tx.$queryRaw`SELECT id FROM Post WHERE id=${scope.originalPostId} FOR UPDATE`
  await lockUsers(tx,[actor.id,scope.subjectUserId]);await assertFreshVoiceAdmin(tx,actor,'voice_review')
  if(actor.id===scope.subjectUserId)reviewError('VOICE_REVIEW_SELF',403)
  await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${scope.resourceId} FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM VoiceReportCase WHERE id=${caseId} FOR UPDATE`
  const row=await tx.voiceReportCase.findUniqueOrThrow({where:{id:caseId},include:{Resource:true}})
  if(row.resourceId!==scope.resourceId||row.subjectUserId!==scope.subjectUserId)reviewError('VOICE_REVIEW_SCOPE_CHANGED')
  if(row.status!=='PENDING'){
   if(action==='CONFIRM'&&row.status==='CONFIRMED'||action==='DISMISS'&&row.status==='DISMISSED')return {status:row.status,replayed:true}
   reviewError('VOICE_REVIEW_ALREADY_DECIDED')
  }
  const cfg=await readVoiceCommentConfig(tx)
  if(action==='HIDE'){
   if(row.temporarilyHiddenAt)return {status:'PENDING',temporarilyHidden:true,replayed:true}
   if(row.Resource.state!=='ATTACHED'||row.Resource.publicRevokedAt)reviewError('VOICE_RESOURCE_ALREADY_REVOKED')
   await tx.voiceCommentResource.update({where:{id:row.resourceId},data:{state:'TEMP_HIDDEN',publicRevokedAt:now}})
   await tx.voiceReportCase.update({where:{id:caseId},data:{temporarilyHiddenAt:now,temporaryHideActorId:actor.id,decisionReason:reason}})
   return {status:'PENDING',temporarilyHidden:true}
  }
  const state=await tx.voicePermissionState.findUnique({where:{userId:row.subjectUserId}})
  if(!state&&action!=='DISMISS')reviewError('VOICE_SUBJECT_STATE_UNAVAILABLE',409)
  const material=state?{caseId,resourceId:row.resourceId,actorId:actor.id,subjectId:row.subjectUserId,caseUpdatedAt:row.updatedAt.toISOString(),stateVersion:state.version,ordinal:state.restrictionOrdinal,epoch:state.counterEpoch,count:state.effectiveViolationCount,policyVersion:cfg.version,reason}:null
  const penalty=state?nextConfirmedVoicePenalty(activePenalty(state,now),state.effectiveViolationCount,now,cfg.policy.penaltyDays):null
  if(action==='PREVIEW'){
   if(!material||!penalty)reviewError('VOICE_SUBJECT_STATE_UNAVAILABLE')
   if(!verifiedEvidenceSha||verifiedEvidenceSha!==row.evidenceSha256||row.evidencePurgedAt)reviewError('VOICE_REVIEW_EVIDENCE_UNAVAILABLE')
   return {status:'PENDING',previewToken:previewToken(material,now),penalty:{...penalty,startsAt:penalty.startsAt.toISOString(),endsAt:penalty.endsAt?.toISOString()??null}}
  }
  const reporters=await tx.voiceReport.findMany({where:{caseId},select:{reporterId:true}})
  const evidenceExpiresAt=new Date(now.getTime()+cfg.policy.evidenceRetentionDays*DAY)
  if(action==='DISMISS'){
   if(row.temporarilyHiddenAt&&row.Resource.state==='TEMP_HIDDEN'&&row.Resource.publicRevokedAt?.getTime()===row.temporarilyHiddenAt.getTime()&&row.Resource.replyId){
    const visible=await tx.reply.findFirst({where:{id:row.Resource.replyId,isDeleted:false,moderationStatus:'NORMAL',Post:{isDeleted:false}},select:{id:true}})
    if(visible)await tx.voiceCommentResource.update({where:{id:row.resourceId},data:{state:'ATTACHED',publicRevokedAt:null}})
   }
   await tx.voiceReportCase.update({where:{id:caseId},data:{status:'DISMISSED',moderatorId:actor.id,decisionAt:now,decisionReason:reason,evidenceExpiresAt}})
   await reportNotices(tx,caseId,reporters,'dismiss','VOICE_REPORT_DISMISSED')
   return {status:'DISMISSED'}
  }
  if(!material||!state||!penalty||!validToken(token,material,now))reviewError('VOICE_REVIEW_CONFIRMATION_REQUIRED',409)
  // A report already saved the immutable private object; a missing/purged
  // evidence object may not be used to justify an irreversible sanction.
  if(row.evidencePurgedAt||!row.evidenceStorageKey||row.evidenceSha256!==row.Resource.sha256||verifiedEvidenceSha!==row.evidenceSha256)reviewError('VOICE_REVIEW_EVIDENCE_UNAVAILABLE',409)
  const before=stateView(state)
  const updated=await tx.voicePermissionState.update({where:{userId:row.subjectUserId},data:{effectiveViolationCount:penalty.confirmedCount,restrictionOrdinal:{increment:1},penaltyStartsAt:penalty.startsAt,penaltyEndsAt:penalty.endsAt,penaltyPermanent:penalty.permanent,currentSeconds:0,version:{increment:1}}})
  await tx.voiceCommentResource.update({where:{id:row.resourceId},data:{state:'REVOKED',publicRevokedAt:now}})
  // Preserve the existing reply tree: pure voice becomes the site's moderation
  // placeholder, while mixed comments retain their original text.
  if(row.Resource.hasText===false&&row.Resource.replyId)await tx.reply.updateMany({where:{id:row.Resource.replyId,isDeleted:false,moderationStatus:'NORMAL'},data:{moderationStatus:'VIOLATION',moderationReason:'VOICE_REPORT_CASE:'+caseId}})
  await tx.voiceReportCase.update({where:{id:caseId},data:{status:'CONFIRMED',moderatorId:actor.id,decisionAt:now,decisionReason:reason,evidenceExpiresAt}})
  await tx.voiceRestrictionEvent.create({data:{userId:row.subjectUserId,caseId,resourceId:row.resourceId,kind:'CONFIRM',ordinal:updated.restrictionOrdinal,counterEpoch:updated.counterEpoch,effectiveCount:updated.effectiveViolationCount,permanent:updated.penaltyPermanent,penaltyStartsAt:updated.penaltyStartsAt,penaltyEndsAt:updated.penaltyEndsAt,actorId:actor.id,reason,beforeState:before,afterState:{...stateView(updated),penaltyDays:[...cfg.policy.penaltyDays]}}})
  await notify(tx,row.subjectUserId,'voice:penalty:'+caseId,'VOICE_PENALTY_CONFIRMED',{caseId,count:penalty.confirmedCount,permanent:penalty.permanent,endsAt:penalty.endsAt?.toISOString()??null,reason})
  await reportNotices(tx,caseId,reporters,'confirmed','VOICE_REPORT_CONFIRMED')
  return {status:'CONFIRMED',count:penalty.confirmedCount,permanent:penalty.permanent,endsAt:penalty.endsAt?.toISOString()??null}
 },txOpts)
}
export async function readVoiceEvidence(actor:Actor,caseId:string,readObject:(key:string)=>Promise<Buffer>=key=>getCosObject(key,10_000)){
 runtime()
 const lookup=async()=>{
  await assertFreshVoiceAdmin(prisma,actor,'voice_review')
  const row=await prisma.voiceReportCase.findUnique({where:{id:caseId},select:{evidenceStorageKey:true,evidenceSha256:true,evidencePurgedAt:true,evidenceExpiresAt:true,status:true}})
  if(!row||row.evidencePurgedAt||!row.evidenceStorageKey||row.status!=='PENDING'&&row.evidenceExpiresAt&&row.evidenceExpiresAt<=new Date())reviewError('VOICE_EVIDENCE_NOT_FOUND',404)
  return row as typeof row&{evidenceStorageKey:string}
 }
 const before=await lookup(),bytes=await readObject(before.evidenceStorageKey)
 if(createHash('sha256').update(bytes).digest('hex')!==before.evidenceSha256)reviewError('VOICE_EVIDENCE_INTEGRITY_FAILED',503)
 const after=await lookup();if(after.evidenceStorageKey!==before.evidenceStorageKey||after.evidenceSha256!==before.evidenceSha256)reviewError('VOICE_EVIDENCE_NOT_FOUND',404)
 return bytes
}

/** Replay effective restrictions from the immutable event order. A reversal
 * does not delete the original event or change the original stage's policy. */
type ReplayEvent={id:string;kind:string;ordinal:number;counterEpoch:number;relatedEventId:string|null;createdAt:Date;penaltyStartsAt:Date|null;afterState:Prisma.JsonValue}
export function replayVoiceRestrictions(events:readonly ReplayEvent[],now:Date){
 const reversed=new Set(events.filter(e=>e.kind==='REVERSE'&&e.relatedEventId).map(e=>e.relatedEventId!))
 let count=0,epoch=1,penalty:VoicePenalty|null=null,priorOrdinal=0
 for(const event of [...events].sort((a,b)=>a.ordinal-b.ordinal)){
  if(event.ordinal!==priorOrdinal+1)reviewError('VOICE_RESTRICTION_HISTORY_INCOMPLETE');priorOrdinal=event.ordinal
  if(event.kind==='CONFIRM'&&!reversed.has(event.id)){
   const meta=event.afterState
   const days=meta&&typeof meta==='object'&&!Array.isArray(meta)?meta.penaltyDays:null
   if(!Array.isArray(days)||days.length!==3||days.some(d=>typeof d!=='number'||!Number.isSafeInteger(d)||d<1||d>365)||!event.penaltyStartsAt)reviewError('VOICE_RESTRICTION_HISTORY_INCOMPLETE')
   const when=event.penaltyStartsAt
   if(penalty&&!penalty.permanent&&penalty.endsAt&&penalty.endsAt<=when)penalty=null
   penalty=nextConfirmedVoicePenalty(penalty,count,when,days as unknown as [number,number,number]);count=penalty.confirmedCount
  }else if(event.kind==='RELEASE')penalty=null
  else if(event.kind==='RESET'){penalty=null;count=0;epoch=event.counterEpoch}
  else if(event.kind!=='CONFIRM'&&event.kind!=='REVERSE')reviewError('VOICE_RESTRICTION_HISTORY_INCOMPLETE')
 }
 if(penalty&&!penalty.permanent&&penalty.endsAt&&penalty.endsAt<=now)penalty=null
 return {count,epoch,penalty,ordinal:priorOrdinal}
}
export async function releaseVoiceRestriction(actor:Actor,userId:string,action:'PREVIEW'|'RELEASE'|'RESET',reasonValue:unknown,requestKey:unknown,token?:unknown){
 runtime()
 if(!isVoiceIdentifier(userId)||!isVoiceIdentifier(requestKey)||!['PREVIEW','RELEASE','RESET'].includes(action))reviewError('VOICE_RESTRICTION_INVALID',400)
 const reason=limitedText(reasonValue,1000)
 if(!reason||typeof reasonValue!=='string'||reasonValue.length>1000)reviewError('VOICE_REVIEW_REASON_REQUIRED',400)
 return prisma.$transaction(async tx=>{
  const now=new Date();await lockUsers(tx,[actor.id,userId]);await assertFreshVoiceAdmin(tx,actor,'voice_manage',action==='RESET'||action==='PREVIEW')
  if(actor.id===userId)reviewError('VOICE_REVIEW_SELF',403)
  const state=await tx.voicePermissionState.findUnique({where:{userId}});if(!state)reviewError('VOICE_SUBJECT_STATE_UNAVAILABLE',404)
  const relatedEventId='release:'+userId+':'+requestKey
  const prior=await tx.voiceRestrictionEvent.findFirst({where:{userId,relatedEventId}})
  if(prior){if(prior.actorId!==actor.id||prior.reason!==reason||prior.kind!==action)reviewError('VOICE_RESTRICTION_REQUEST_CONFLICT');return {status:'RELEASED',replayed:true,effectiveCount:prior.effectiveCount}}
  const material={action:'RESET',userId,requestKey,actorId:actor.id,ordinal:state.restrictionOrdinal,stateVersion:state.version,counterEpoch:state.counterEpoch,count:state.effectiveViolationCount,reason}
  if(action==='PREVIEW')return {status:'PREVIEW',effectiveCount:state.effectiveViolationCount,resultCount:0,previewToken:previewToken(material,now)}
  if(action==='RESET'&&!validToken(token,material,now))reviewError('VOICE_REVIEW_CONFIRMATION_REQUIRED')
  if(action==='RELEASE'&&!activePenalty(state,now))return {status:'ALREADY_RELEASED',effectiveCount:state.effectiveViolationCount}
  const before=stateView(state)
  let updated=await tx.voicePermissionState.update({where:{userId},data:{penaltyStartsAt:null,penaltyEndsAt:null,penaltyPermanent:false,currentSeconds:0,restrictionOrdinal:{increment:1},version:{increment:1},...(action==='RESET'?{effectiveViolationCount:0,counterEpoch:{increment:1}}:{})}})
  await reconcileAfterRestriction(tx,userId,now);updated=await tx.voicePermissionState.findUniqueOrThrow({where:{userId}})
  const event=await tx.voiceRestrictionEvent.create({data:{userId,kind:action,relatedEventId,ordinal:updated.restrictionOrdinal,counterEpoch:updated.counterEpoch,effectiveCount:updated.effectiveViolationCount,permanent:false,actorId:actor.id,reason,beforeState:before,afterState:stateView(updated)}})
  await notify(tx,userId,'voice:release:'+event.id,'VOICE_PENALTY_RELEASED',{count:updated.effectiveViolationCount,seconds:updated.currentSeconds})
  return {status:'RELEASED',effectiveCount:updated.effectiveViolationCount,seconds:updated.currentSeconds}
 },txOpts)
}
export async function reverseVoiceViolation(actor:Actor,caseId:string,action:'PREVIEW'|'REVERSE',reasonValue:unknown,token?:unknown){
 runtime()
 if(!isVoiceIdentifier(caseId)||!['PREVIEW','REVERSE'].includes(action))reviewError('VOICE_REVIEW_INVALID',400)
 const reason=limitedText(reasonValue,1000);if(!reason||typeof reasonValue!=='string'||reasonValue.length>1000)reviewError('VOICE_REVIEW_REASON_REQUIRED',400)
 const scope=await prisma.voiceReportCase.findUnique({where:{id:caseId},select:{originalPostId:true,subjectUserId:true,resourceId:true}})
 if(!scope)reviewError('VOICE_REPORT_NOT_FOUND',404)
 return prisma.$transaction(async tx=>{
  const now=new Date()
  await tx.$queryRaw`SELECT id FROM Post WHERE id=${scope.originalPostId} FOR UPDATE`
  await lockUsers(tx,[actor.id,scope.subjectUserId]);await assertFreshVoiceAdmin(tx,actor,'voice_manage');await assertFreshVoiceAdmin(tx,actor,'voice_review')
  if(actor.id===scope.subjectUserId)reviewError('VOICE_REVIEW_SELF',403)
  await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${scope.resourceId} FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM VoiceReportCase WHERE id=${caseId} FOR UPDATE`
  const row=await tx.voiceReportCase.findUniqueOrThrow({where:{id:caseId},include:{Resource:true}})
  if(row.status==='REVERSED')return {status:'REVERSED',replayed:true}
  if(row.status!=='CONFIRMED')reviewError('VOICE_REVIEW_NOT_CONFIRMED')
  const state=await tx.voicePermissionState.findUnique({where:{userId:scope.subjectUserId}})
  const confirmed=await tx.voiceRestrictionEvent.findUnique({where:{caseId_kind:{caseId,kind:'CONFIRM'}}})
  if(!state||!confirmed||confirmed.userId!==scope.subjectUserId||confirmed.resourceId!==row.resourceId)reviewError('VOICE_RESTRICTION_HISTORY_INCOMPLETE')
  const events=await tx.voiceRestrictionEvent.findMany({where:{userId:scope.subjectUserId},orderBy:{ordinal:'asc'}})
  const actual=replayVoiceRestrictions(events,now)
  const active=activePenalty(state,now)
  if(actual.count!==state.effectiveViolationCount||actual.epoch!==state.counterEpoch||actual.ordinal!==state.restrictionOrdinal||Boolean(actual.penalty?.permanent)!==Boolean(active?.permanent)||actual.penalty?.endsAt?.getTime()!==active?.endsAt?.getTime())reviewError('VOICE_RESTRICTION_HISTORY_INCOMPLETE')
  const nextOrdinal=state.restrictionOrdinal+1,synthetic:ReplayEvent={id:'preview',kind:'REVERSE',ordinal:nextOrdinal,counterEpoch:state.counterEpoch,relatedEventId:confirmed.id,createdAt:now,penaltyStartsAt:null,afterState:{}}
  const replay=replayVoiceRestrictions([...events,synthetic],now),material={action:'REVERSE',caseId,confirmedId:confirmed.id,actorId:actor.id,stateVersion:state.version,ordinal:state.restrictionOrdinal,reason}
  if(action==='PREVIEW')return {status:'PREVIEW',previewToken:previewToken(material,now),effectiveCount:replay.count,permanent:Boolean(replay.penalty?.permanent),endsAt:replay.penalty?.endsAt?.toISOString()??null}
  if(!validToken(token,material,now))reviewError('VOICE_REVIEW_CONFIRMATION_REQUIRED')
  const before=stateView(state)
  let updated=await tx.voicePermissionState.update({where:{userId:scope.subjectUserId},data:{restrictionOrdinal:nextOrdinal,effectiveViolationCount:replay.count,counterEpoch:replay.epoch,penaltyStartsAt:replay.penalty?.startsAt??null,penaltyEndsAt:replay.penalty?.endsAt??null,penaltyPermanent:Boolean(replay.penalty?.permanent),currentSeconds:0,version:{increment:1}}})
  await reconcileAfterRestriction(tx,scope.subjectUserId,now);updated=await tx.voicePermissionState.findUniqueOrThrow({where:{userId:scope.subjectUserId}})
  if(row.Resource.state==='REVOKED'&&row.Resource.replyId&&row.Resource.publicRevokedAt?.getTime()===row.decisionAt?.getTime()){
   const reply=await tx.reply.findFirst({where:{id:row.Resource.replyId,isDeleted:false,Post:{isDeleted:false}},select:{id:true,moderationStatus:true,moderationReason:true}})
   const ownedModeration=reply?.moderationStatus==='VIOLATION'&&reply.moderationReason==='VOICE_REPORT_CASE:'+caseId
   if(ownedModeration)await tx.reply.updateMany({where:{id:reply!.id,isDeleted:false,moderationStatus:'VIOLATION',moderationReason:'VOICE_REPORT_CASE:'+caseId},data:{moderationStatus:'NORMAL',moderationReason:null}})
   if(reply&&(reply.moderationStatus==='NORMAL'||ownedModeration))await tx.voiceCommentResource.update({where:{id:row.resourceId},data:{state:'ATTACHED',publicRevokedAt:null}})
  }
  await tx.voiceReportCase.update({where:{id:caseId},data:{status:'REVERSED'}})
  const event=await tx.voiceRestrictionEvent.create({data:{userId:scope.subjectUserId,caseId,resourceId:row.resourceId,relatedEventId:confirmed.id,kind:'REVERSE',ordinal:updated.restrictionOrdinal,counterEpoch:updated.counterEpoch,effectiveCount:updated.effectiveViolationCount,permanent:updated.penaltyPermanent,penaltyStartsAt:updated.penaltyStartsAt,penaltyEndsAt:updated.penaltyEndsAt,actorId:actor.id,reason,beforeState:before,afterState:stateView(updated)}})
  await notify(tx,scope.subjectUserId,'voice:reverse:'+event.id,'VOICE_PENALTY_REVERSED',{caseId,count:updated.effectiveViolationCount,permanent:updated.penaltyPermanent,endsAt:updated.penaltyEndsAt?.toISOString()??null})
  return {status:'REVERSED',effectiveCount:updated.effectiveViolationCount,permanent:updated.penaltyPermanent,endsAt:updated.penaltyEndsAt?.toISOString()??null}
 },txOpts)
}
async function reconcileAfterRestriction(tx:Db,userId:string,now:Date){
 const {reconcileVoicePermissionInTransaction}=await import('@/lib/voice-comment-permission')
 await reconcileVoicePermissionInTransaction(tx,userId,now,'send')
}
