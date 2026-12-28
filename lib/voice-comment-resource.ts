import { createHash,randomUUID } from 'node:crypto'
import type { Prisma,VoiceCommentResource } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildPublicPostWhere } from '@/lib/post-moderation'
import { readOwnVoicePermission,reconcileVoicePermissionInTransaction,requireVoiceCommentInTransaction,VoicePermissionError } from '@/lib/voice-comment-permission'
import { normalizeVoiceCommentAudio,VoiceAudioError } from '@/lib/voice-comment-audio'
import { uploadPrivateSiteImage } from '@/lib/site-media-storage'
import { getCosObject } from '@/lib/tencent-cos'
import {assertChameleonRenderedDuration,chameleonInputLimit,requireChameleonSelection,type ChameleonSelection,ChameleonError} from '@/lib/voice-chameleon-server'

const LEASE_MS=180_000,STAGED_MS=24*60*60_000,MAX_STAGED=5
const idPattern=/^[A-Za-z0-9_-]{1,100}$/
export const isVoiceIdentifier=(value:unknown):value is string=>typeof value==='string'&&idPattern.test(value)
const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex')
type Db=Prisma.TransactionClient
export class VoiceResourceError extends Error{constructor(readonly code:string,readonly status=400){super(code);this.name='VoiceResourceError'}}
export type VoiceMetadata={resourceId:string;durationMs:number;waveform:number[];hasAudibleSignal:boolean;effect?:{id:string;version:number;name:string}}
const txOptions={isolationLevel:'ReadCommitted' as const,maxWait:3000,timeout:20_000}
const uploadSlots={active:0,owners:new Set<string>()}
export function acquireVoiceUploadSlot(owner:string){
 if(uploadSlots.active>=2||uploadSlots.owners.has(owner))throw new VoiceResourceError('VOICE_UPLOAD_BUSY',429)
 uploadSlots.active++;uploadSlots.owners.add(owner)
 let released=false
 return ()=>{if(released)return;released=true;uploadSlots.active--;uploadSlots.owners.delete(owner)}
}
export async function readVoiceBody(request:Request,limit:number):Promise<Buffer>{
 const len=request.headers.get('content-length')
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>limit))throw new VoiceResourceError('VOICE_AUDIO_SIZE_LIMIT',413)
 const reader=request.body?.getReader();if(!reader)throw new VoiceResourceError('VOICE_AUDIO_EMPTY')
 const chunks:Buffer[]=[];let size=0,timer:ReturnType<typeof setTimeout>|undefined,cancel=false
 const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{cancel=true;reject(new VoiceResourceError('VOICE_AUDIO_UPLOAD_TIMEOUT',408))},20_000)})
 try{for(;;){const part=await Promise.race([reader.read(),timeout]);if(part.done)break;size+=part.value.byteLength;if(size>limit){cancel=true;throw new VoiceResourceError('VOICE_AUDIO_SIZE_LIMIT',413)}chunks.push(Buffer.from(part.value))}}
 finally{if(timer)clearTimeout(timer);if(cancel)void reader.cancel().catch(()=>{});try{reader.releaseLock()}catch{}}
 if(!size)throw new VoiceResourceError('VOICE_AUDIO_EMPTY')
 return Buffer.concat(chunks,size)
}
function metadata(row:Pick<VoiceCommentResource,'id'|'durationMs'|'waveform'|'hasAudibleSignal'|'chameleonEffectId'|'chameleonEffectVersion'|'chameleonEffectName'>):VoiceMetadata{
 if(!row.durationMs||!Array.isArray(row.waveform)||row.waveform.length!==80||!row.waveform.every(x=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=255))throw new VoiceResourceError('VOICE_RESOURCE_METADATA_INVALID',503)
 return {resourceId:row.id,durationMs:row.durationMs,waveform:row.waveform as number[],hasAudibleSignal:Boolean(row.hasAudibleSignal),...(row.chameleonEffectId&&row.chameleonEffectVersion&&row.chameleonEffectName?{effect:{id:row.chameleonEffectId,version:row.chameleonEffectVersion,name:row.chameleonEffectName}}:{})}
}
async function lockUploadScope(tx:Db,ownerId:string,postId:string,now:Date){
 await tx.$queryRaw`SELECT id FROM Post WHERE id=${postId} FOR UPDATE`
 if(!await tx.post.findFirst({where:{...buildPublicPostWhere(now),id:postId,isLocked:false,Board:{isActive:true}},select:{id:true}}))throw new VoiceResourceError('VOICE_POST_UNAVAILABLE',404)
 await tx.$queryRaw`SELECT id FROM User WHERE id=${ownerId} FOR UPDATE`
 if(!await tx.user.findFirst({where:{id:ownerId,status:'ACTIVE',isDeleted:false,Profile:{isNot:null}},select:{id:true}}))throw new VoiceResourceError('VOICE_ACCOUNT_UNAVAILABLE',403)
}
export async function voiceUploadPermission(ownerId:string){
 const permission=await readOwnVoicePermission(ownerId)
 if(!permission.enabled)throw new VoicePermissionError('VOICE_COMMENT_DISABLED',404)
 if(!permission.seconds)throw new VoicePermissionError('VOICE_COMMENT_NOT_PERMITTED')
 return permission
}
/** Processing and COS operations never hold a database lock. Each attempt owns
 * an immutable private key; an expired attempt can never publish over a newer one. */
type VoiceObjectStorage={put:(key:string,bytes:Buffer,contentType:string)=>Promise<unknown>;get:(key:string)=>Promise<Buffer>}
const privateVoiceObjectStorage:VoiceObjectStorage={put:(key,bytes,contentType)=>uploadPrivateSiteImage({key,body:bytes,contentType,timeoutMs:12_000,hardTimeout:true}),get:key=>getCosObject(key,12_000)}
export async function uploadVoiceComment(input:{ownerId:string;postId:string;requestKey:string;mime:string;source:Buffer;chameleon?:ChameleonSelection|null},storage:VoiceObjectStorage=privateVoiceObjectStorage):Promise<VoiceMetadata>{
 const {ownerId,postId,requestKey,source}=input,selection=input.chameleon??null,mime=input.mime.toLowerCase().split(';')[0].trim(),sourceSha256=digest(source)
 if(!isVoiceIdentifier(postId)||!isVoiceIdentifier(requestKey)||!mime||mime.length>100)throw new VoiceResourceError('VOICE_UPLOAD_REQUEST_INVALID')
 const reservation=await prisma.$transaction(async tx=>{
  const now=new Date();await lockUploadScope(tx,ownerId,postId,now)
  const permission=await reconcileVoicePermissionInTransaction(tx,ownerId,now,'send')
  if(!permission.enabled)throw new VoicePermissionError('VOICE_COMMENT_DISABLED',404)
  if(!permission.seconds)throw new VoicePermissionError('VOICE_COMMENT_NOT_PERMITTED')
  const chosen=selection?await requireChameleonSelection(tx,selection,permission,true):null
  const inputMaxBytes=chameleonInputLimit(permission,selection,mime)
  if(source.length>inputMaxBytes)throw new VoiceResourceError('VOICE_AUDIO_SIZE_LIMIT',413)
  let row=await tx.voiceCommentResource.findUnique({where:{ownerId_clientRequestKey:{ownerId,clientRequestKey:requestKey}}})
  if(row){
   if(row.postId!==postId||row.sourceSha256!==sourceSha256||row.sourceBytes!==source.length||row.sourceMime!==mime||row.chameleonEffectId!==(selection?.effectId??null)||row.chameleonEffectVersion!==(selection?.effectVersion??null)||row.chameleonSourceMs!==(selection?.sourceMs??null))throw new VoiceResourceError('VOICE_UPLOAD_REQUEST_CONFLICT',409)
   if(row.state==='ATTACHED'&&row.replyId&&row.originalReplyId===row.replyId)return {existing:metadata(row)} as const
   if(row.state==='READY'&&row.expiresAt&&row.expiresAt>now)return {existing:metadata(row)} as const
   if(!['STAGED','FAILED','READY'].includes(row.state)||row.publicRevokedAt)throw new VoiceResourceError('VOICE_RESOURCE_UNAVAILABLE',409)
   if(row.currentAttemptId){
    const prev=await tx.voiceUploadAttempt.findUnique({where:{id:row.currentAttemptId}})
    if(prev?.state==='PROCESSING'&&prev.leaseExpiresAt>now)throw new VoiceResourceError('VOICE_UPLOAD_PENDING',409)
    if(prev&&['PROCESSING','STORED'].includes(prev.state))await tx.voiceUploadAttempt.update({where:{id:prev.id},data:{state:'SUPERSEDED',finishedAt:now}})
   }
  }else{
   const active=await tx.voiceCommentResource.count({where:{ownerId,state:{in:['STAGED','READY']},expiresAt:{gt:now}}})
   if(active>=MAX_STAGED)throw new VoiceResourceError('VOICE_UPLOAD_STAGED_LIMIT',429)
   row=await tx.voiceCommentResource.create({data:{ownerId,postId,clientRequestKey:requestKey,sourceSha256,sourceMime:mime,sourceBytes:source.length,expiresAt:new Date(now.getTime()+STAGED_MS),...(chosen&&selection?{chameleonEffectId:selection.effectId,chameleonEffectVersion:selection.effectVersion,chameleonEffectName:chosen.effect.name,chameleonSourceMs:selection.sourceMs}:{})}})
  }
  const leaseToken=randomUUID(),storageKey='voice-comment/v1/'+row.id+'/'+leaseToken+'.m4a'
  const attempt=await tx.voiceUploadAttempt.create({data:{resourceId:row.id,leaseToken,storageKey,sourceSha256,leaseExpiresAt:new Date(now.getTime()+LEASE_MS)}})
  await tx.voiceCommentResource.update({where:{id:row.id},data:{state:'STAGED',currentAttemptId:attempt.id,storageKey:null,sha256:null,verifiedAt:null,expiresAt:new Date(now.getTime()+STAGED_MS)}})
  return {attempt,rowId:row.id,seconds:permission.seconds,maxBytes:permission.audioMaxBytes,inputMaxBytes,plannedMs:chosen?.plan.durationMs??null} as const
 },txOptions)
 if('existing' in reservation&&reservation.existing)return reservation.existing
 if(!reservation.attempt)throw new VoiceResourceError('VOICE_RESERVATION_UNAVAILABLE',503)
 const {attempt,rowId,seconds,maxBytes,inputMaxBytes,plannedMs}=reservation
 try{
  const audio=await normalizeVoiceCommentAudio({bytes:source,declaredMime:mime,maxSeconds:seconds,maxBytes:inputMaxBytes})
  if(audio.size>maxBytes)throw new VoiceResourceError('VOICE_AUDIO_SIZE_LIMIT',413)
  if(plannedMs!==null)assertChameleonRenderedDuration(audio.durationMs,plannedMs)
  await storage.put(attempt.storageKey,audio.bytes,audio.contentType)
  const stored=await storage.get(attempt.storageKey)
  if(stored.length!==audio.size||digest(stored)!==audio.sha256||!stored.equals(audio.bytes))throw new VoiceResourceError('VOICE_STORAGE_VERIFICATION_FAILED',503)
  return await prisma.$transaction(async tx=>{
   const now=new Date();await lockUploadScope(tx,ownerId,postId,now)
   const resource=await tx.voiceCommentResource.findUnique({where:{id:rowId}})
   const current=await tx.voiceUploadAttempt.findUnique({where:{id:attempt.id}})
   if(!resource||resource.ownerId!==ownerId||resource.currentAttemptId!==attempt.id||resource.state!=='STAGED'||current?.state!=='PROCESSING'||current.leaseExpiresAt<=now)throw new VoiceResourceError('VOICE_UPLOAD_LEASE_EXPIRED',409)
   const currentPermission=await requireVoiceCommentInTransaction(tx,ownerId,audio.durationMs,{nested:false,hasText:false},now)
   if(selection){const chosen=await requireChameleonSelection(tx,selection,currentPermission,true);assertChameleonRenderedDuration(audio.durationMs,chosen.plan.durationMs);if(audio.size>currentPermission.audioMaxBytes)throw new VoiceResourceError('VOICE_AUDIO_SIZE_LIMIT',413)}
   await tx.voiceUploadAttempt.update({where:{id:attempt.id},data:{state:'STORED',verifiedSha256:audio.sha256,verifiedBytes:audio.size,finishedAt:now}})
   const ready=await tx.voiceCommentResource.update({where:{id:rowId},data:{state:'READY',storageKey:attempt.storageKey,sha256:audio.sha256,durationMs:audio.durationMs,fileSize:audio.size,mimeType:audio.contentType,codec:audio.codec,waveform:audio.waveform,hasAudibleSignal:audio.hasAudibleSignal,verifiedAt:now,expiresAt:new Date(now.getTime()+STAGED_MS)}})
   return metadata(ready)
  },txOptions)
 }catch(error){
  const code=error instanceof VoiceResourceError||error instanceof VoiceAudioError||error instanceof VoicePermissionError||error instanceof ChameleonError?error.code:'VOICE_UPLOAD_FAILED'
  await prisma.$transaction(async tx=>{
   await tx.voiceCommentResource.updateMany({where:{id:rowId,currentAttemptId:attempt.id,state:'STAGED'},data:{state:'FAILED'}})
   await tx.voiceUploadAttempt.updateMany({where:{id:attempt.id,state:'PROCESSING'},data:{state:'FAILED',finishedAt:new Date(),errorCode:code}})
  },txOptions).catch(()=>{})
  throw error
 }
}

type AttachmentInput={ownerId:string;postId:string;resourceId:string;parentId:string|null;text:string;mentions:readonly {userId:string;startIndex:number;endIndex:number;displayText:string}[]}
export function voiceAttachmentHash(input:AttachmentInput){
 return digest(JSON.stringify({v:1,ownerId:input.ownerId,postId:input.postId,resourceId:input.resourceId,parentId:input.parentId,text:input.text,mentions:[...input.mentions].sort((a,b)=>a.userId.localeCompare(b.userId))}))
}
/** Called only in the original Reply transaction after Post and sorted User
 * locks. Replays return the already committed reply, never new points or tasks. */
export async function prepareVoiceAttachment(tx:Db,input:AttachmentInput,now:Date){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1'||process.env.VOICE_COMMENT_RELEASE_READY!=='1')throw new VoiceResourceError('VOICE_COMMENT_DISABLED',404)
 await tx.$queryRaw`SELECT id FROM VoiceCommentResource WHERE id=${input.resourceId} FOR UPDATE`
 const resource=await tx.voiceCommentResource.findUnique({where:{id:input.resourceId}})
 if(!resource||resource.ownerId!==input.ownerId||resource.postId!==input.postId)throw new VoiceResourceError('VOICE_RESOURCE_NOT_FOUND',404)
 const payloadHash=voiceAttachmentHash(input)
 if(resource.originalReplyId){
  if(resource.attachPayloadHash!==payloadHash)throw new VoiceResourceError('VOICE_ATTACHMENT_CONFLICT',409)
  if(!resource.replyId||resource.replyId!==resource.originalReplyId)throw new VoiceResourceError('VOICE_ATTACHMENT_ALREADY_CONSUMED',409)
  const reply=await tx.reply.findFirst({where:{id:resource.replyId,authorId:input.ownerId,postId:input.postId,parentId:input.parentId,isDeleted:false,moderationStatus:'NORMAL'},select:{id:true}})
  if(!reply||resource.state!=='ATTACHED'||resource.publicRevokedAt)throw new VoiceResourceError('VOICE_ATTACHMENT_ALREADY_CONSUMED',409)
  return {replayedReplyId:reply.id,voice:metadata(resource)} as const
 }
 if(resource.state!=='READY'||!resource.expiresAt||resource.expiresAt<=now||!resource.verifiedAt||!resource.sha256||!resource.storageKey||!resource.currentAttemptId||resource.publicRevokedAt||!resource.durationMs)throw new VoiceResourceError('VOICE_RESOURCE_NOT_READY',409)
 const attempt=await tx.voiceUploadAttempt.findUnique({where:{id:resource.currentAttemptId}})
 if(attempt?.state!=='STORED'||attempt.resourceId!==resource.id||attempt.storageKey!==resource.storageKey||attempt.verifiedSha256!==resource.sha256||attempt.verifiedBytes!==resource.fileSize||attempt.storageDeletedAt)throw new VoiceResourceError('VOICE_RESOURCE_NOT_VERIFIED',409)
 if(input.parentId&&!await voiceAncestorsVisible(tx,input.postId,input.parentId))throw new VoiceResourceError('VOICE_PARENT_UNAVAILABLE',409)
 const permission=await requireVoiceCommentInTransaction(tx,input.ownerId,resource.durationMs,{nested:Boolean(input.parentId),hasText:Boolean(input.text.trim())},now)
 if(resource.chameleonEffectId){
  if(!resource.chameleonEffectVersion||!resource.chameleonSourceMs)throw new ChameleonError('CHAMELEON_SELECTION_INVALID',409)
  await requireChameleonSelection(tx,{effectId:resource.chameleonEffectId,effectVersion:resource.chameleonEffectVersion,sourceMs:resource.chameleonSourceMs},permission,true)
 }
 return {resourceId:resource.id,payloadHash,hasText:Boolean(input.text.trim()),voice:metadata(resource)} as const
}
export async function attachPreparedVoice(tx:Db,prepared:{resourceId:string;payloadHash:string;hasText:boolean},replyId:string,now:Date){
 const result=await tx.voiceCommentResource.updateMany({where:{id:prepared.resourceId,state:'READY',originalReplyId:null,replyId:null,publicRevokedAt:null,expiresAt:{gt:now}},data:{replyId,originalReplyId:replyId,attachPayloadHash:prepared.payloadHash,hasText:prepared.hasText,state:'ATTACHED',attachedAt:now,expiresAt:null}})
 if(result.count!==1)throw new VoiceResourceError('VOICE_ATTACHMENT_CONFLICT',409)
}

/** Player scope is independent of sending entitlement and voice penalties.
 * Both post visibility and the complete comment ancestry must still allow play. */
export async function voiceAncestorsVisible(db:Db,postId:string,startId:string){
 let current:string|null=startId
 const seen=new Set<string>()
 for(let level=0;current&&level<20;level++){
  if(seen.has(current))return false
  seen.add(current)
  const row:{parentId:string|null;TopicActivitySubmission:{status:string;rewardEntryId:string|null}|null}|null=await db.reply.findFirst({where:{id:current,postId,isDeleted:false,...(level===0?{moderationStatus:'NORMAL' as const}:{}),User:{status:'ACTIVE',isDeleted:false,Profile:{isNot:null}}},select:{parentId:true,TopicActivitySubmission:{select:{status:true,rewardEntryId:true}}}})
  if(!row||row.TopicActivitySubmission&&(row.TopicActivitySubmission.status!=='APPROVED'||row.TopicActivitySubmission.rewardEntryId!==null))return false
  current=row.parentId
 }
 return current===null
}
export async function resolveVoicePlayback(resourceId:string,viewer:{id:string;role:string},db:Db=prisma){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1'||process.env.VOICE_COMMENT_RELEASE_READY!=='1'||!isVoiceIdentifier(resourceId))throw new VoiceResourceError('VOICE_AUDIO_NOT_FOUND',404)
 const resource=await db.voiceCommentResource.findFirst({where:{id:resourceId,state:'ATTACHED',publicRevokedAt:null,replyId:{not:null},Reply:{is:{isDeleted:false,moderationStatus:'NORMAL',User:{status:'ACTIVE',isDeleted:false,Profile:{isNot:null}}}}},select:{id:true,replyId:true,originalReplyId:true,postId:true,storageKey:true,sha256:true,fileSize:true,mimeType:true,currentAttemptId:true}})
 if(!resource||!resource.replyId||resource.replyId!==resource.originalReplyId||!resource.currentAttemptId||!resource.storageKey||!resource.sha256||!resource.fileSize||resource.mimeType!=='audio/mp4')throw new VoiceResourceError('VOICE_AUDIO_NOT_FOUND',404)
 const post=await db.post.findFirst({where:{id:resource.postId,OR:[buildPublicPostWhere(),{authorId:viewer.id,visibility:'PRIVATE',isDeleted:false,concertShowId:null,status:'PUBLISHED',publicationStatus:'PUBLISHED',publishedAt:{not:null},moderationStatus:'APPROVED'},{...(viewer.role==='ADMIN'||viewer.role==='SUPER_ADMIN'?{visibility:'PRIVATE',isDeleted:false,concertShowId:null,status:'PUBLISHED',publicationStatus:'PUBLISHED',publishedAt:{not:null},moderationStatus:'APPROVED'}:{id:'__denied__'})}]},select:{id:true}})
 if(!post||!await voiceAncestorsVisible(db,resource.postId,resource.replyId))throw new VoiceResourceError('VOICE_AUDIO_NOT_FOUND',404)
 const attempt=await db.voiceUploadAttempt.findUnique({where:{id:resource.currentAttemptId}})
 if(!attempt||attempt.resourceId!==resource.id||attempt.state!=='STORED'||attempt.storageDeletedAt||attempt.storageKey!==resource.storageKey||attempt.verifiedSha256!==resource.sha256||attempt.verifiedBytes!==resource.fileSize||resource.storageKey!=='voice-comment/v1/'+resource.id+'/'+attempt.leaseToken+'.m4a')throw new VoiceResourceError('VOICE_AUDIO_NOT_FOUND',404)
 return resource as typeof resource&{storageKey:string;sha256:string;fileSize:number}
}
export async function readVoicePlaybackBytes(resourceId:string,viewer:{id:string;role:string},readObject:(key:string)=>Promise<Buffer>=key=>getCosObject(key,10_000)){
 const before=await resolveVoicePlayback(resourceId,viewer)
 const bytes=await readObject(before.storageKey)
 if(bytes.length!==before.fileSize||digest(bytes)!==before.sha256)throw new VoiceResourceError('VOICE_AUDIO_INTEGRITY_FAILED',503)
 const after=await resolveVoicePlayback(resourceId,viewer)
 if(after.storageKey!==before.storageKey||after.sha256!==before.sha256||after.fileSize!==before.fileSize)throw new VoiceResourceError('VOICE_AUDIO_NOT_FOUND',404)
 return bytes
}
export function voiceByteRange(header:string|null,size:number):{start:number;end:number}|null{
 if(!header)return null
 const match=/^bytes=(\d*)-(\d*)$/.exec(header)
 if(!match||!Number.isSafeInteger(size)||size<1||(!match[1]&&!match[2]))throw new VoiceResourceError('VOICE_RANGE_INVALID',416)
 let start:number,end:number
 if(!match[1]){const suffix=Number(match[2]);if(!Number.isSafeInteger(suffix)||suffix<1)throw new VoiceResourceError('VOICE_RANGE_INVALID',416);start=Math.max(0,size-suffix);end=size-1}
 else{start=Number(match[1]);end=match[2]?Number(match[2]):size-1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||start>end)throw new VoiceResourceError('VOICE_RANGE_INVALID',416);end=Math.min(end,size-1)}
 return {start,end}
}

/** For an already-authorized post/list only. Batch all metadata and ancestor
 * visibility checks, without fetching or signing any audio objects. */
export async function voiceMetadataForVisibleReplies(db:Db,postId:string,replyIds:readonly string[],viewerId?:string|null){
 const result=new Map<string,VoiceMetadata>()
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1'||process.env.VOICE_COMMENT_RELEASE_READY!=='1'||!viewerId||!replyIds.length)return result
 const ids=[...new Set(replyIds)].slice(0,500)
 const resources=await db.voiceCommentResource.findMany({where:{postId,replyId:{in:ids},state:'ATTACHED',publicRevokedAt:null},select:{id:true,replyId:true,originalReplyId:true,durationMs:true,waveform:true,hasAudibleSignal:true,chameleonEffectId:true,chameleonEffectVersion:true,chameleonEffectName:true}})
 if(!resources.length)return result
 const nodes=new Map<string,{parentId:string|null;ok:boolean;normal:boolean}>()
 let frontier=resources.flatMap(row=>row.replyId?[row.replyId]:[])
 for(let depth=0;depth<20&&frontier.length;depth++){
  const wanted=[...new Set(frontier)].filter(id=>!nodes.has(id))
  const found=await db.reply.findMany({where:{id:{in:wanted},postId,isDeleted:false,User:{status:'ACTIVE',isDeleted:false,Profile:{isNot:null}}},select:{id:true,parentId:true,moderationStatus:true,TopicActivitySubmission:{select:{status:true,rewardEntryId:true}}}})
  for(const row of found)nodes.set(row.id,{parentId:row.parentId,normal:row.moderationStatus==='NORMAL',ok:!row.TopicActivitySubmission||row.TopicActivitySubmission.status==='APPROVED'&&row.TopicActivitySubmission.rewardEntryId===null})
  frontier=found.flatMap(row=>row.parentId&&!nodes.has(row.parentId)?[row.parentId]:[])
 }
 for(const resource of resources){
  if(!resource.replyId||resource.replyId!==resource.originalReplyId)continue
  let cur:string|null=resource.replyId;const seen=new Set<string>();let valid=true
  for(let depth=0;cur&&depth<20;depth++){const node=nodes.get(cur);if(!node?.ok||depth===0&&!node.normal||seen.has(cur)){valid=false;break}seen.add(cur);cur=node.parentId}
  if(valid&&cur===null){try{result.set(resource.replyId,metadata(resource))}catch{/* Invalid metadata stays hidden; operator can audit the resource. */}}
 }
 return result
}
