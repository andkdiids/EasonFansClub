import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getBeijingDateKey,shiftBeijingDateKey } from '@/lib/beijing-time'
import { getShanghaiWeekKey } from '@/lib/community-rewards'
import { completedGrowthTaskDates } from '@/lib/growth-tasks/service'
import { DEFAULT_VOICE_COMMENT_POLICY,parseVoiceCommentPolicy,voiceRules,type VoiceCommentPolicy } from '@/lib/voice-comment-config'
import {voiceActivityRuleHash,seedVoiceActivityCheckpoint,restoreVoiceActivityForExemptions,persistClosedVoiceActivity} from '@/lib/voice-comment-exemptions'
import { advanceVoiceActivity,evaluateVoiceActivityPair,longestConsecutiveCheckin,realTaskStreak,voiceLongQualification,voicePermission,type VoiceActivity,type VoicePenalty,type VoiceSeconds } from '@/lib/voice-comment-policy'

const CONFIG_ID='VOICE_COMMENT_V1',MAX_CHECKIN_ROWS=50_000,MAX_REQUEST_ADVANCE_DAYS=35,RECENT_TASK_DAYS=35,MAX_TASK_WEEKS=10
const DATE_MS=86_400_000
type Db=Prisma.TransactionClient
type VoiceConfig={enabled:boolean;activatedAt:Date|null;version:number;policy:VoiceCommentPolicy}
type View={enabled:boolean;registeredDays:number;historicalLongestCheckin:number;longQualificationSeconds:VoiceSeconds;longQualificationStage:number;historicalMaxSeconds:VoiceSeconds;seconds:VoiceSeconds;candidateSeconds:VoiceSeconds;dailyTaskStreak:number;taskStreakExact:boolean;advancedEverEarned:boolean;advancedActive:boolean;unrepairedDays:number;recoveryRequired:number;recoveryProgress:number;recoveryRemaining:number;syncing:boolean;historyEvidence:string;penalty:{permanent:boolean;startsAt:string|null;endsAt:string|null;effectiveViolationCount:number;active:boolean;reason:string|null}|null;globallyBlocked:boolean;adminExempt:boolean;stages:VoiceCommentPolicy['stages'];firstAdvancedDays:number;nestedReplyEnabled:boolean;textWithVoiceEnabled:boolean;audioMaxBytes:number;transcriptionEnabled:boolean;policyVersion:number}
export class VoicePermissionError extends Error{constructor(readonly code:string,readonly status=403){super(code);this.name='VoicePermissionError'}}
const daysBetween=(a:string,b:string)=>Math.round((Date.parse(b+'T00:00:00+08:00')-Date.parse(a+'T00:00:00+08:00'))/DATE_MS)
export async function readVoiceCommentConfig(tx:Db):Promise<VoiceConfig>{
 if((process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1'||process.env.VOICE_COMMENT_RELEASE_READY!=='1'))return {enabled:false,activatedAt:null,version:1,policy:DEFAULT_VOICE_COMMENT_POLICY}
 const record=await tx.voiceCommentConfig.findUnique({where:{id:CONFIG_ID}})
 if(!record)return {enabled:false,activatedAt:null,version:1,policy:DEFAULT_VOICE_COMMENT_POLICY}
 const policy=parseVoiceCommentPolicy(record.policy)
 return {enabled:record.enabled===true&&Boolean(record.activatedAt)&&policy.reportEnabled,activatedAt:record.activatedAt,version:record.version,policy}
}
async function taskDays(tx:Db,userId:string,from:string,through:string,now:Date,before?:Date){
 const start=getShanghaiWeekKey(new Date(from+'T00:00:00+08:00')),finish=getShanghaiWeekKey(new Date(through+'T00:00:00+08:00'))
 const done=new Set<string>()
 let week=start,loops=0
 while(week<=finish){
  if(++loops>MAX_TASK_WEEKS)throw new VoicePermissionError('VOICE_ACTIVITY_RANGE_LIMIT',503)
  for(const key of await completedGrowthTaskDates(tx,userId,week,now,before,{includeLaunchGrace:false}))if(key>=start&&key<=through)done.add(key)
  const next=shiftBeijingDateKey(week,7);if(next===week)throw new VoicePermissionError('VOICE_ACTIVITY_RANGE_INVALID',503);week=next
 }
 return {coverageFrom:start,completedKeys:[...done].sort()}
}
async function exemptions(tx:Db,userId:string,from:string,through:string){
 const rows=await tx.voiceActivityExemption.findMany({where:{dateKey:{gte:from,lte:through},revokedAt:null,OR:[{userId:null},{userId}]},select:{dateKey:true},distinct:['dateKey']})
 return rows.map(row=>row.dateKey)
}
async function originalCheckinKeys(tx:Db,userId:string,createdBefore?:Date){
 const records=await tx.checkIn.findMany({where:{userId,...(createdBefore?{createdAt:{lt:createdBefore}}:{})},select:{checkinDateKey:true},orderBy:{checkinDateKey:'asc'},take:MAX_CHECKIN_ROWS+1})
 if(records.length>MAX_CHECKIN_ROWS)throw new VoicePermissionError('VOICE_CHECKIN_SOURCE_LIMIT',503)
 return records.map(row=>row.checkinDateKey)
}
async function notify(tx:Db,userId:string,key:string,eventType:string,payload:Prisma.InputJsonValue,deliver:boolean,now:Date){
 await tx.voiceNoticeOutbox.upsert({where:{dedupeKey:key},create:{dedupeKey:key,recipientId:userId,eventType,payload,...(deliver?{}:{processedAt:now})},update:{}})
}
function previousActivity(row:{finalizedEverEarned:boolean;finalizedActive:boolean;finalizedUnrepairedDays:number;finalizedRecoveryProgress:number;lastProcessedDay:string|null}|null):VoiceActivity|null{
 return row?.lastProcessedDay?{everEarned:row.finalizedEverEarned,active:row.finalizedActive,unrepairedDays:row.finalizedUnrepairedDays,recoveryProgress:row.finalizedRecoveryProgress,lastProcessedDay:row.lastProcessedDay}:null
}
function disabledView(config:VoiceConfig):View{return {enabled:false,registeredDays:0,historicalLongestCheckin:0,longQualificationSeconds:0,longQualificationStage:0,historicalMaxSeconds:0,seconds:0,candidateSeconds:0,dailyTaskStreak:0,taskStreakExact:false,advancedEverEarned:false,advancedActive:false,unrepairedDays:0,recoveryRequired:0,recoveryProgress:0,recoveryRemaining:0,syncing:false,historyEvidence:'DISABLED',penalty:null,globallyBlocked:false,adminExempt:false,stages:config.policy.stages,firstAdvancedDays:config.policy.firstAdvancedDays,nestedReplyEnabled:config.policy.nestedReplyEnabled,textWithVoiceEnabled:config.policy.textWithVoiceEnabled,audioMaxBytes:config.policy.audioMaxBytes,transcriptionEnabled:false,policyVersion:config.version}}
/** Caller uses the same transaction to attach any uploaded audio and create the Reply.
 * Lock the immutable internal user ID before checking sanctions and writing derived state.
 * Neither original CheckIn nor original task completion/reward is mutated. */
export async function reconcileVoicePermissionInTransaction(tx:Db,userId:string,now=new Date(),mode:'view'|'send'='view'):Promise<View>{
 // Keep permission reads under the immutable account lock. In MySQL a
 // repeatable-read snapshot opened before the lock can still see pre-launch
 // evidence after another tab or worker commits its first checkpoint.
 // Voice transaction owners use ReadCommitted; ordinary text keeps its policy.
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1'||process.env.VOICE_COMMENT_RELEASE_READY!=='1')return disabledView(await readVoiceCommentConfig(tx))
 await tx.$queryRaw`SELECT id FROM User WHERE id=${userId} FOR UPDATE`
 const config=await readVoiceCommentConfig(tx)
 if(!config.enabled||!config.activatedAt)return disabledView(config)
 const user=await tx.user.findUnique({where:{id:userId},select:{id:true,uid:true,createdAt:true,role:true,status:true,isDeleted:true}})
 if(!user)throw new VoicePermissionError('VOICE_ACCOUNT_UNKNOWN',401)
 const rules=voiceRules(config.policy,true),today=getBeijingDateKey(now)
 const previous=await tx.voicePermissionState.findUnique({where:{userId}})
 const source=await tx.checkIn.aggregate({where:{userId},_count:{_all:true},_max:{createdAt:true}})
 const priorLongest=previous?.historicalLongestCheckin??0
 const sameKnown=previous!==null&&previous.sourceCheckinCount===source._count._all&&previous.sourceCheckinLatest?.getTime()===source._max.createdAt?.getTime()
 const longest=sameKnown?priorLongest:longestConsecutiveCheckin(await originalCheckinKeys(tx,userId),today,priorLongest)
 const measured=voiceLongQualification(user.createdAt,now,longest,rules)
 const qualifiedPrior=previous?.historyEvidence==='PRELAUNCH_VERIFIED'?null:previous
 const retainedStage=Math.max(measured.stage,qualifiedPrior?.longQualificationStage??0)
 if(retainedStage>4)throw new VoicePermissionError('VOICE_LONG_STAGE_INVALID',503)
 const growth={...measured,stage:retainedStage,highest:(retainedStage?rules.stages[retainedStage-1].seconds:0) as VoiceSeconds}
 let prevActivity=previousActivity(previous)
 // Bootstrap old accounts from real records at the actual first feature activation,
 // never retroactively count pre-launch missed days as a voice downgrade.
 if(!prevActivity&&user.createdAt<=config.activatedAt&&config.activatedAt<=now){
  const dayAtLaunch=getBeijingDateKey(config.activatedAt)
  const launchLongest=longestConsecutiveCheckin(await originalCheckinKeys(tx,userId,config.activatedAt),dayAtLaunch)
  const launchGrowth=voiceLongQualification(user.createdAt,config.activatedAt,launchLongest,rules)
  const launch=await taskDays(tx,userId,shiftBeijingDateKey(dayAtLaunch,-rules.firstAdvancedDays),dayAtLaunch,config.activatedAt,config.activatedAt)
  prevActivity=advanceVoiceActivity({previous:null,today:dayAtLaunch,completedKeys:launch.completedKeys.filter(day=>day<dayAtLaunch),coverageFrom:launch.coverageFrom,advancedLongQualified:launchGrowth.stage>=2,rules})
 }
 const activityRuleHash=voiceActivityRuleHash(rules)
 const launchDay=getBeijingDateKey(config.activatedAt),accountDay=getBeijingDateKey(user.createdAt),firstVoiceDay=launchDay>accountDay?launchDay:accountDay
 // The initial launch anchor and all subsequent closed states are voice-only.
 // Do not label a legacy checkpoint with a new policy if it was never recorded.
 if(prevActivity&&!previous?.lastProcessedDay)await seedVoiceActivityCheckpoint(tx,userId,prevActivity,activityRuleHash)
 const correction=await restoreVoiceActivityForExemptions(tx,userId,prevActivity,firstVoiceDay,activityRuleHash)
 prevActivity=correction.previous
 const recentDays=mode==='view'||!previous?Math.max(RECENT_TASK_DAYS,rules.firstAdvancedDays):prevActivity?.everEarned||growth.stage<2?1:rules.firstAdvancedDays
 const recentFrom=shiftBeijingDateKey(today,-recentDays)
 const recent=await taskDays(tx,userId,recentFrom,today,now)
 const streak=realTaskStreak(recent.completedKeys,today)
 const anchor=recent.completedKeys.includes(today)?today:shiftBeijingDateKey(today,-1)
 const exact=streak<daysBetween(recent.coverageFrom,anchor)+1||recent.coverageFrom<=getBeijingDateKey(user.createdAt)
 let syncing=false
 let evaluatedDay=today
 if(prevActivity?.everEarned&&daysBetween(prevActivity.lastProcessedDay,today)>MAX_REQUEST_ADVANCE_DAYS){
  // Bound request work for a long-inactive account. A worker repeatedly advances
  // the durable cursor; until fully reconciled, no advanced permission is assumed.
  evaluatedDay=shiftBeijingDateKey(prevActivity.lastProcessedDay,MAX_REQUEST_ADVANCE_DAYS+1);syncing=true
 }
 const workStart=prevActivity?.everEarned?shiftBeijingDateKey(prevActivity.lastProcessedDay,1):growth.stage>=2?shiftBeijingDateKey(evaluatedDay,-rules.firstAdvancedDays):recent.coverageFrom
 const taskSource=evaluatedDay===today&&workStart>=recent.coverageFrom?recent:await taskDays(tx,userId,workStart,evaluatedDay,now)
 const workKeys=syncing?taskSource.completedKeys.filter(day=>day<evaluatedDay):taskSource.completedKeys
 const waived=await exemptions(tx,userId,taskSource.coverageFrom,evaluatedDay)
 const todayStart=new Date(today+'T00:00:00+08:00')
 let closedAdvancedLongQualified=Boolean(prevActivity?.everEarned)
 if(!closedAdvancedLongQualified&&qualifiedPrior&&qualifiedPrior.updatedAt<todayStart&&qualifiedPrior.longQualificationStage>=2)closedAdvancedLongQualified=true
 if(!closedAdvancedLongQualified&&growth.stage>=2&&user.createdAt<todayStart){
  const closedNow=new Date(todayStart.getTime()-1)
  const closedLongest=longestConsecutiveCheckin(await originalCheckinKeys(tx,userId,todayStart),shiftBeijingDateKey(today,-1),qualifiedPrior&&qualifiedPrior.updatedAt<todayStart?qualifiedPrior.historicalLongestCheckin:0)
  closedAdvancedLongQualified=voiceLongQualification(user.createdAt,closedNow,closedLongest,rules).stage>=2||Boolean(qualifiedPrior&&qualifiedPrior.updatedAt<todayStart&&qualifiedPrior.longQualificationStage>=2)
 }
 const pair=evaluateVoiceActivityPair({previous:prevActivity,today:evaluatedDay,completedKeys:workKeys,exemptKeys:syncing?waived.filter(day=>day<evaluatedDay):waived,coverageFrom:taskSource.coverageFrom,advancedLongQualified:growth.stage>=2,closedAdvancedLongQualified,rules})
 const closed=pair.closed,activity=syncing?closed:pair.current
 await persistClosedVoiceActivity(tx,{userId,previous:prevActivity,closed,completedKeys:workKeys,exemptKeys:syncing?waived.filter(day=>day<evaluatedDay):waived,rules,ruleHash:activityRuleHash,firstDay:firstVoiceDay})
 const exemptionUnverified=await tx.voiceActivityExemptionApplication.findFirst({where:{userId,status:'UNVERIFIED'},select:{exemptionId:true}})
 const admin=rules.adminExempt&&(user.role==='ADMIN'||user.role==='SUPER_ADMIN'),globallyBlocked=user.status!=='ACTIVE'||user.isDeleted
 const priorPenalty:VoicePenalty|null=previous?.penaltyStartsAt?{permanent:previous.penaltyPermanent,startsAt:previous.penaltyStartsAt,endsAt:previous.penaltyEndsAt,confirmedCount:previous.effectiveViolationCount}:null
 const expired=Boolean(priorPenalty&&!priorPenalty.permanent&&priorPenalty.endsAt&&priorPenalty.endsAt<=now)
 const penalty=expired?null:priorPenalty
 const effectiveActivity=syncing?{...activity,active:false}:activity
 const result=voicePermission({now,longQualification:growth.highest,activity:effectiveActivity,admin,globallyBlocked,penalty,historicalMax:(previous?.highestUnlockedSeconds??0) as VoiceSeconds,rules})
 const data={registeredDays:growth.registrationDays,historicalLongestCheckin:longest,longQualificationSeconds:growth.highest,longQualificationStage:growth.stage,highestUnlockedSeconds:result.historicalMax,currentSeconds:result.actual,currentTaskStreak:mode==='send'&&qualifiedPrior?qualifiedPrior.currentTaskStreak:streak,taskStreakExact:mode==='send'&&qualifiedPrior?qualifiedPrior.taskStreakExact:exact,
  advancedEverEarned:activity.everEarned,advancedActive:activity.active,unrepairedDays:activity.unrepairedDays,recoveryProgress:activity.recoveryProgress,
  finalizedEverEarned:closed.everEarned,finalizedActive:closed.active,finalizedUnrepairedDays:closed.unrepairedDays,finalizedRecoveryProgress:closed.recoveryProgress,lastProcessedDay:closed.lastProcessedDay,
  historyEvidence:syncing?'SYNCING':exemptionUnverified?'EXEMPTION_UNVERIFIED':'VERIFIED',sourceCheckinCount:source._count._all,sourceCheckinLatest:source._max.createdAt,policyVersion:config.version,
  ...(expired?{penaltyStartsAt:null,penaltyEndsAt:null,penaltyPermanent:false}:{})}
 const prior=previous as unknown as Record<string,unknown>|null
 const changed=!prior||Object.entries(data).some(([key,value])=>{const old=prior[key];return value instanceof Date&&old instanceof Date?value.getTime()!==old.getTime():value!==old})
 if(changed){const version=(previous?.version??0)+1;await tx.voicePermissionState.upsert({where:{userId},create:{userId,...data,version},update:{...data,version}})}
 {
  if(!expired&&!(previous?.advancedEverEarned&&!previous.advancedActive&&activity.active)&&result.actual>(previous?.highestUnlockedSeconds??0))await notify(tx,userId,'voice:unlock:'+userId+':'+result.actual,'VOICE_PERMISSION_UNLOCKED',{seconds:result.actual},config.policy.noticeEnabled,now)
  if(previous?.finalizedActive&&!closed.active&&!syncing)await notify(tx,userId,'voice:loss:'+userId+':'+closed.lastProcessedDay,'VOICE_PERMISSION_DOWNGRADED',{seconds:result.actual,missing:activity.unrepairedDays},config.policy.noticeEnabled,now)
  if(previous?.advancedEverEarned&&!previous.advancedActive&&activity.active&&!syncing)await notify(tx,userId,'voice:restore:'+userId+':'+activity.lastProcessedDay,'VOICE_PERMISSION_RESTORED',{seconds:result.actual,viaOutage:correction.replaying,restricted:result.actual<30},config.policy.noticeEnabled,now)
  if(expired&&priorPenalty?.endsAt)await notify(tx,userId,'voice:expired:'+userId+':'+priorPenalty.endsAt.toISOString(),'VOICE_PENALTY_EXPIRED',{seconds:result.actual},config.policy.noticeEnabled,now)
 }
 const penaltyReason=penalty&&mode==='view'?(await tx.voiceRestrictionEvent.findFirst({where:{userId,kind:'CONFIRM',Case:{status:'CONFIRMED'}},orderBy:{ordinal:'desc'},select:{reason:true}}))?.reason??null:null
 return {enabled:true,registeredDays:growth.registrationDays,historicalLongestCheckin:longest,longQualificationSeconds:growth.highest,longQualificationStage:growth.stage,historicalMaxSeconds:result.historicalMax,seconds:result.actual,candidateSeconds:result.candidate,
  dailyTaskStreak:streak,taskStreakExact:exact,advancedEverEarned:activity.everEarned,advancedActive:activity.active&&!syncing,unrepairedDays:activity.unrepairedDays,recoveryRequired:result.required,recoveryProgress:activity.recoveryProgress,recoveryRemaining:result.remaining,syncing,historyEvidence:data.historyEvidence,
  penalty:penalty?{permanent:penalty.permanent,startsAt:penalty.startsAt.toISOString(),endsAt:penalty.endsAt?.toISOString()??null,effectiveViolationCount:penalty.confirmedCount,active:true,reason:penaltyReason}:null,globallyBlocked,adminExempt:admin,stages:config.policy.stages,firstAdvancedDays:rules.firstAdvancedDays,nestedReplyEnabled:config.policy.nestedReplyEnabled,textWithVoiceEnabled:config.policy.textWithVoiceEnabled,audioMaxBytes:config.policy.audioMaxBytes,transcriptionEnabled:config.policy.transcriptionEnabled,policyVersion:config.version}
}
export async function readOwnVoicePermission(userId:string,now=new Date()){return prisma.$transaction(tx=>reconcileVoicePermissionInTransaction(tx,userId,now),{isolationLevel:'ReadCommitted',maxWait:3000,timeout:15_000})}
export async function requireVoiceCommentInTransaction(tx:Db,userId:string,actualDurationMs:number,options:{nested:boolean;hasText:boolean},now=new Date()){
 const permission=await reconcileVoicePermissionInTransaction(tx,userId,now,'send')
 if(!permission.enabled)throw new VoicePermissionError('VOICE_COMMENT_DISABLED',404)
 if(!permission.seconds)throw new VoicePermissionError('VOICE_COMMENT_NOT_PERMITTED')
 if(!Number.isSafeInteger(actualDurationMs)||actualDurationMs<1000||actualDurationMs>60_000||actualDurationMs>permission.seconds*1000)throw new VoicePermissionError('VOICE_COMMENT_DURATION_LIMIT',400)
 if(options.nested&&!permission.nestedReplyEnabled||options.hasText&&!permission.textWithVoiceEnabled)throw new VoicePermissionError('VOICE_COMMENT_VARIANT_DISABLED')
 return permission
}

/** Offline first-launch preparation only. Evidence is derived from the actual
 * existing sources; this does not unlock, establish a finalized day, emit a
 * notice, or alter the original checkin/task/fee/reward records. On activation
 * the authority above recomputes against the real first activation timestamp.
 * The official runner must hold the existing release maintenance lock. */
async function requirePrelaunchVoiceHistory(tx:Db){
 const flags=['VOICE_COMMENT_RUNTIME_ENABLED','VOICE_COMMENT_WORKER_ENABLED','VOICE_COMMENT_RELEASE_READY','VOICE_COMMENT_TRANSCRIPTION_READY']
 if(flags.some(key=>process.env[key]!=='0'))throw new VoicePermissionError('VOICE_HISTORY_REQUIRES_DARK_RELEASE',409)
 const config=await tx.voiceCommentConfig.findUnique({where:{id:CONFIG_ID}})
 if(config?.enabled||config?.activatedAt)throw new VoicePermissionError('VOICE_HISTORY_ALREADY_ACTIVATED',409)
 return {policy:config?parseVoiceCommentPolicy(config.policy):DEFAULT_VOICE_COMMENT_POLICY,version:config?.version??0}
}
const historyScope=(now:Date)=>({isDeleted:false,status:{in:['ACTIVE','MUTED','BANNED'] as ('ACTIVE'|'MUTED'|'BANNED')[]},createdAt:{lte:now}})
export async function inspectPrelaunchVoiceHistory(now=new Date()){
 return prisma.$transaction(async tx=>{
  await requirePrelaunchVoiceHistory(tx)
  const scope=historyScope(now)
  const [eligible,prepared,missing,other,notices]=await Promise.all([
   tx.user.count({where:scope}),
   tx.user.count({where:{...scope,VoicePermissionState:{is:{historyEvidence:'PRELAUNCH_VERIFIED',lastProcessedDay:null,currentSeconds:0,highestUnlockedSeconds:0,advancedEverEarned:false}}}}),
   tx.user.count({where:{...scope,VoicePermissionState:null}}),
   tx.voicePermissionState.count({where:{historyEvidence:{not:'PRELAUNCH_VERIFIED'}}}),
   tx.voiceNoticeOutbox.count(),
  ])
  return {eligible,prepared,missing,other,notices,consistent:prepared+missing===eligible&&other===0&&notices===0}
 })
}
export async function preparePrelaunchVoiceHistoryBatch(limit:number,now=new Date()){
 if(process.env.VOICE_HISTORY_BOOTSTRAP_APPROVED!=='1'||!Number.isSafeInteger(limit)||limit<1||limit>50)throw new VoicePermissionError('VOICE_HISTORY_BATCH_NOT_APPROVED',409)
 const before=await inspectPrelaunchVoiceHistory(now)
 if(!before.consistent)throw new VoicePermissionError('VOICE_HISTORY_UNEXPECTED_STATE',409)
 const candidates=await prisma.user.findMany({where:{...historyScope(now),VoicePermissionState:null},orderBy:{id:'asc'},take:limit,select:{id:true}})
 let prepared=0,skipped=0
 for(const {id:userId} of candidates){
  const changed=await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM User WHERE id=${userId} FOR UPDATE`
   const config=await requirePrelaunchVoiceHistory(tx)
   const user=await tx.user.findFirst({where:{id:userId,...historyScope(now)},select:{createdAt:true}})
   if(!user||await tx.voicePermissionState.findUnique({where:{userId},select:{userId:true}}))return false
   const today=getBeijingDateKey(now),rules=voiceRules(config.policy,true)
   const dates=await originalCheckinKeys(tx,userId,now)
   const source=await tx.checkIn.aggregate({where:{userId,createdAt:{lt:now}},_count:{_all:true},_max:{createdAt:true}})
   if(source._count._all!==dates.length)throw new VoicePermissionError('VOICE_HISTORY_SOURCE_CHANGED',409)
   const longest=longestConsecutiveCheckin(dates,today)
   const qualification=voiceLongQualification(user.createdAt,now,longest,rules)
   const real=await taskDays(tx,userId,shiftBeijingDateKey(today,-Math.max(RECENT_TASK_DAYS,rules.firstAdvancedDays)),today,now,now)
   const streak=realTaskStreak(real.completedKeys,today)
   const anchor=real.completedKeys.includes(today)?today:shiftBeijingDateKey(today,-1)
   const exact=streak<daysBetween(real.coverageFrom,anchor)+1||real.coverageFrom<=getBeijingDateKey(user.createdAt)
   await tx.voicePermissionState.create({data:{userId,registeredDays:qualification.registrationDays,historicalLongestCheckin:longest,longQualificationStage:qualification.stage,longQualificationSeconds:qualification.highest,currentTaskStreak:streak,taskStreakExact:exact,historyEvidence:'PRELAUNCH_VERIFIED',sourceCheckinCount:source._count._all,sourceCheckinLatest:source._max.createdAt,policyVersion:config.version||1}})
   return true
  },{maxWait:1000,timeout:10_000})
  if(changed)prepared++;else skipped++
 }
 const after=await inspectPrelaunchVoiceHistory(now)
 if(!after.consistent)throw new VoicePermissionError('VOICE_HISTORY_UNEXPECTED_STATE',409)
 return {batchPrepared:prepared,skipped,...after}
}
