import {cleanupOneVoiceAttempt,cleanupOneVoiceEvidence} from '@/lib/voice-comment-cleanup'
import {prisma} from '@/lib/prisma'
import {createNotificationWithDb} from '@/lib/notification-write'
import {VOICE_REPORT_AGGREGATE_KEY} from '@/lib/voice-comment-notification-keys'
import {readOwnVoicePermission,readVoiceCommentConfig} from '@/lib/voice-comment-permission'
import {getBeijingDateKey,shiftBeijingDateKey} from '@/lib/beijing-time'
import {isDeploymentDbMaintenanceHeld} from '@/lib/deployment-db-maintenance-hold'
import {runUnlessDeploymentHeld} from '@/lib/instagram/worker-hold'
const SWEEP_MS=10_000,PERMISSION_MS=60_000,txOpts={timeout:20_000,maxWait:3000}
const failedUsers=new Map<string,number>()
function enabled(){return process.env.VOICE_COMMENT_RUNTIME_ENABLED==='1'&&process.env.VOICE_COMMENT_WORKER_ENABLED==='1'&&process.env.VOICE_COMMENT_RELEASE_READY==='1'}
function notice(event:{eventType:string;payload:unknown}){
 const p=event.payload&&typeof event.payload==='object'&&!Array.isArray(event.payload)?event.payload as Record<string,unknown>:{}
 const seconds=Number(p.seconds)||0,count=Number(p.count)||0
 switch(event.eventType){
  case 'VOICE_PERMISSION_UNLOCKED':return {title:'語音權限已解鎖',content:'你的語音評論最長時長已解鎖至 '+seconds+' 秒。'}
  case 'VOICE_PERMISSION_DOWNGRADED':return {title:'高級語音權限暫時鎖定',content:'每日任務已中斷，目前可發送最長 '+seconds+' 秒語音。'}
  case 'VOICE_PERMISSION_RESTORED':return {title:p.restricted?'高級語音活躍資格已恢復':'語音權限已恢復',content:(p.viaOutage?'醫務部已按故障豁免重新核算活躍資格。':'已完成高級語音活躍資格恢復。')+(p.restricted?'目前仍受帳號或語音處罰限制。':'你可發送最長 '+seconds+' 秒語音。')}
  case 'VOICE_REPORT_SUBMITTED':return {title:'已收到語音舉報',content:'已收到你的舉報，醫務部將進行審核。'}
  case 'VOICE_REPORT_CONFIRMED':return {title:'語音舉報審核結果',content:'你舉報的語音已確認違規，醫務部已按規則處理。'}
  case 'VOICE_REPORT_DISMISSED':return {title:'語音舉報審核結果',content:'本次語音舉報經人工審核不成立。'}
  case 'VOICE_PENALTY_CONFIRMED':return {title:p.permanent?'語音權限已永久停用':'語音權限已暫停',content:'第 '+count+' 次確認語音違規。'+(p.permanent?'語音發布權限已永久限制。':typeof p.endsAt==='string'?'限制至 '+new Date(p.endsAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京時間）。':'')}
  case 'VOICE_PENALTY_EXPIRED':return {title:'臨時語音限制已到期',content:'你的語音權限已按目前成長狀態重新計算。'}
  case 'VOICE_PENALTY_RELEASED':return {title:'語音限制已解除',content:'醫務部已解除語音限制，現有語音權限已重新計算。'}
  case 'VOICE_PENALTY_REVERSED':return {title:'語音處罰已修正',content:'醫務部已撤銷錯誤的語音處罰，按其餘有效記錄重新核算。'}
  default:throw Error('VOICE_NOTICE_EVENT_UNKNOWN')
 }
}
export async function flushVoiceNotices(now=new Date(),limit=40){
 const rows=await prisma.voiceNoticeOutbox.findMany({where:{processedAt:null,nextAttemptAt:{lte:now}},orderBy:[{nextAttemptAt:'asc'},{id:'asc'}],take:Math.min(100,Math.max(1,limit)),select:{id:true}})
 let done=0
 for(const candidate of rows){
  try{const processed=await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM VoiceNoticeOutbox WHERE id=${candidate.id} FOR UPDATE`
   const row=await tx.voiceNoticeOutbox.findUnique({where:{id:candidate.id}})
   if(!row||row.processedAt||row.nextAttemptAt>now)return false
   const message=notice(row)
   const recipient=await tx.user.findUnique({where:{id:row.recipientId},select:{isDeleted:true,status:true}})
   if(recipient&&!recipient.isDeleted&&recipient.status!=='DELETED'){
    const key='voice-notice:'+row.id
    const found=await tx.notification.findUnique({where:{recipientId_key:{recipientId:row.recipientId,key}},select:{id:true}})
    if(!found)await createNotificationWithDb(tx,{data:{recipientId:row.recipientId,key,type:'SYSTEM',title:message.title,content:message.content,link:'/notifications'}},{operation:'voice.notice',userId:row.recipientId})
   }
   await tx.voiceNoticeOutbox.update({where:{id:row.id},data:{processedAt:now}})
   return true
  },txOpts);if(processed)done++}
  catch{const row=await prisma.voiceNoticeOutbox.findUnique({where:{id:candidate.id},select:{attempts:true}}).catch(()=>null);if(row)await prisma.voiceNoticeOutbox.updateMany({where:{id:candidate.id,processedAt:null},data:{attempts:{increment:1},nextAttemptAt:new Date(now.getTime()+Math.min(3_600_000,10_000*2**Math.min(9,row.attempts)))}}).catch(()=>{})}
 }
 return done
}
/** Dedicated SYSTEM notification key. Never use REVIEW type, post counts,
 * legacy review rows or post review archive helpers for voice reports. */
export async function reconcileVoiceReviewAggregate(now=new Date()){
 return prisma.$transaction(async tx=>{
  const lock=await tx.$queryRaw<{id:string}[]>`SELECT id FROM VoiceCommentConfig WHERE id='VOICE_COMMENT_V1' FOR UPDATE`
  if(!lock.length)return {pending:0,reviewers:0}
  const pending=await tx.voiceReportCase.count({where:{status:'PENDING'}})
  const latest=pending?await tx.voiceReportCase.findFirst({where:{status:'PENDING'},orderBy:[{firstReportedAt:'desc'},{id:'desc'}],select:{firstReportedAt:true}}):null
  const reviewers=await tx.user.findMany({where:{status:'ACTIVE',isDeleted:false,OR:[{role:'SUPER_ADMIN'},{role:'ADMIN',AdminPermission:{some:{permissionKey:'voice_review',enabled:true}}}]},select:{id:true}})
  const ids=reviewers.map(x=>x.id)
  await tx.notification.updateMany({where:{key:VOICE_REPORT_AGGREGATE_KEY,completedAt:null,...(pending?{recipientId:{notIn:ids}}:{})},data:{aggregateCount:0,completedAt:now}})
  if(!pending||!latest)return {pending,reviewers:ids.length}
  const title='新語音舉報待審核',content='當前有 '+pending+' 條語音舉報待審核。',link='/admin/voice-comments/reports?status=PENDING'
  const existing=await tx.notification.findMany({where:{recipientId:{in:ids},key:VOICE_REPORT_AGGREGATE_KEY},select:{id:true,recipientId:true,aggregateCount:true,completedAt:true,createdAt:true}})
  const byUser=new Map(existing.map(x=>[x.recipientId,x]))
  for(const id of ids){
   const row=byUser.get(id)
   if(!row)await createNotificationWithDb(tx,{data:{recipientId:id,key:VOICE_REPORT_AGGREGATE_KEY,type:'SYSTEM',title,content,link,aggregateCount:pending,createdAt:latest.firstReportedAt}},{operation:'voice.report.aggregate',userId:id})
   else{
    const newCase=row.completedAt!==null||latest.firstReportedAt>row.createdAt||pending>(row.aggregateCount??0)
    if(newCase||pending!==row.aggregateCount)await tx.notification.update({where:{id:row.id},data:{title,content,link,aggregateCount:pending,completedAt:null,...(newCase?{createdAt:latest.firstReportedAt,readAt:null,isRead:false}:{})}})
   }
  }
  return {pending,reviewers:ids.length}
 },txOpts)
}
async function reconcilePermissions(now:Date){
 const config=await prisma.$transaction(tx=>readVoiceCommentConfig(tx))
 if(!config.enabled)return
 const closed=shiftBeijingDateKey(getBeijingDateKey(now),-1)
 for(const [id,until] of failedUsers)if(until<=now.getTime())failedUsers.delete(id)
 const excluded=[...failedUsers.keys()].slice(0,500)
 const retired: {id:string}[]=[]
 // Outage corrections may be submitted after the daily cursor was already
 // finalized. Bound this additional scan, leaving normal daily reconciliation
 // at least eight slots and retaining request-time correction as authority.
 const outages=await prisma.voiceActivityExemption.findMany({where:{revokedAt:null,dateKey:{lte:closed}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:16,select:{id:true,userId:true,dateKey:true}})
 for(const outage of outages){
  if(retired.length>=8)break
  const rows=await prisma.user.findMany({where:{status:{in:['ACTIVE','MUTED','BANNED']},isDeleted:false,createdAt:{lt:new Date(shiftBeijingDateKey(outage.dateKey,1)+'T00:00:00+08:00')},id:{...(outage.userId?{equals:outage.userId}:{}),notIn:[...excluded,...retired.map(x=>x.id)]},VoicePermissionState:{is:{lastProcessedDay:{gte:outage.dateKey}}},VoiceActivityExemptionApplications:{none:{exemptionId:outage.id}}},select:{id:true},orderBy:{id:'asc'},take:8-retired.length})
  retired.push(...rows)
 }
 const candidates=[...retired,...await prisma.user.findMany({where:{status:{in:['ACTIVE','MUTED','BANNED']},isDeleted:false,id:{notIn:[...excluded,...retired.map(x=>x.id)]},Profile:{isNot:null},OR:[{VoicePermissionState:null},{VoicePermissionState:{is:{OR:[{lastProcessedDay:null},{lastProcessedDay:{lt:closed}},{penaltyPermanent:false,penaltyEndsAt:{lte:now}}]}}}]},select:{id:true},orderBy:{id:'asc'},take:16-retired.length})]
 for(const row of candidates){if(isDeploymentDbMaintenanceHeld())break;try{await readOwnVoicePermission(row.id,now)}catch{if(failedUsers.size<500)failedUsers.set(row.id,now.getTime()+5*60_000)}}
}
export function startVoiceCommentWorker(){
 if(!enabled())return async()=>{}
 let stopped=false,running:Promise<void>|null=null,lastPermissions=0,lastCleanup=0
 function wake(){
  if(stopped||running||!enabled()||isDeploymentDbMaintenanceHeld())return
  running=(async()=>{
   try{
    await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>flushVoiceNotices())
    await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>reconcileVoiceReviewAggregate())
    if(Date.now()-lastCleanup>=PERMISSION_MS){lastCleanup=Date.now();await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>cleanupOneVoiceAttempt());await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>cleanupOneVoiceEvidence())}
    if(Date.now()-lastPermissions>=PERMISSION_MS){lastPermissions=Date.now();await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>reconcilePermissions(new Date()))}
   }catch(error){console.warn('[voice-comment.worker]',{name:error instanceof Error?error.name:'UNKNOWN'})}
  })().finally(()=>{running=null})
 }
 const timer=setInterval(wake,SWEEP_MS);timer.unref?.();wake()
 return async()=>{stopped=true;clearInterval(timer);await running}
}
