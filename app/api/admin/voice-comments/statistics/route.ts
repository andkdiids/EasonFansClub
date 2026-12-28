import type{Prisma} from '@prisma/client'
import {NextResponse} from 'next/server'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin} from '@/lib/security'
import {assertFreshVoiceAdmin} from '@/lib/voice-comment-moderation'
import {getBeijingDateKey,shiftBeijingDateKey} from '@/lib/beijing-time'
import {getShanghaiWeekKey} from '@/lib/community-rewards'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
function period(params:URLSearchParams,now:Date){
 const scope=params.get('scope')||'TODAY',today=getBeijingDateKey(now)
 let start:string|null=today,end=today
 if(scope==='WEEK')start=getShanghaiWeekKey(now)
 else if(scope==='MONTH')start=today.slice(0,7)+'-01'
 else if(scope==='ALL')start=null
 else if(scope==='CUSTOM'){start=params.get('start');end=params.get('end')||'';if(!start||!end)throw new VoiceResourceError('VOICE_STATISTICS_RANGE_INVALID',400)}
 else if(scope!=='TODAY')throw new VoiceResourceError('VOICE_STATISTICS_RANGE_INVALID',400)
 const valid=(key:string)=>/^\d{4}-\d{2}-\d{2}$/.test(key)&&Number.isFinite(Date.parse(key+'T00:00:00+08:00'))&&getBeijingDateKey(new Date(key+'T00:00:00+08:00'))===key
 if(!valid(end)||start!==null&&(!valid(start)||start>end)||end>today)throw new VoiceResourceError('VOICE_STATISTICS_RANGE_INVALID',400)
 const range:Prisma.DateTimeFilter={...(start?{gte:new Date(start+'T00:00:00+08:00')}:{}),lt:new Date(shiftBeijingDateKey(end,1)+'T00:00:00+08:00')}
 return {scope,start,end,range}
}
export async function GET(request:Request){
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({code:'VOICE_COMMENT_DISABLED'},{status:404,headers})
 try{
  await assertFreshVoiceAdmin(prisma,guard.user,'voice_manage')
  const now=new Date(),p=period(new URL(request.url).searchParams,now),range=p.range
  const sentWhere:Prisma.VoiceCommentResourceWhereInput={originalReplyId:{not:null},attachedAt:range}
  const account:Prisma.UserWhereInput={isDeleted:false,Profile:{isNot:null},status:{in:['ACTIVE','MUTED','BANNED']}}
  const current:Prisma.VoicePermissionStateWhereInput={User:{...account,status:'ACTIVE'},penaltyPermanent:false,OR:[{penaltyEndsAt:null},{penaltyEndsAt:{lte:now}}]}
  const data=await prisma.$transaction(async tx=>{
   const [sent,participants,plays,long,currentGroups,allAccounts,knownAccounts,blocked,activePenalty,advancedLocked,restored,reportCases,reporters,reportEvents,decisions,pending,storage,recognition,transcriptionFailures,lastState]=await Promise.all([
    tx.voiceCommentResource.aggregate({where:sentWhere,_count:{_all:true},_sum:{durationMs:true},_avg:{durationMs:true}}),
    tx.voiceCommentResource.groupBy({by:['ownerId'],where:sentWhere,_count:{_all:true}}),
    tx.voicePlaybackEvent.count({where:{createdAt:range}}),
    tx.voicePermissionState.groupBy({by:['longQualificationSeconds'],where:{User:account},_count:{_all:true}}),
    tx.voicePermissionState.groupBy({by:['currentSeconds'],where:current,_count:{_all:true}}),
    tx.user.count({where:account}),tx.voicePermissionState.count({where:{User:account}}),
    tx.voicePermissionState.count({where:{User:account,OR:[{User:{status:{not:'ACTIVE'}}},{penaltyPermanent:true},{penaltyEndsAt:{gt:now}}]}}),
    tx.voicePermissionState.groupBy({by:['effectiveViolationCount','penaltyPermanent'],where:{User:account,OR:[{penaltyPermanent:true},{penaltyEndsAt:{gt:now}}]},_count:{_all:true}}),
    tx.voicePermissionState.count({where:{...current,advancedEverEarned:true,advancedActive:false}}),
    tx.voiceNoticeOutbox.groupBy({by:['recipientId'],where:{eventType:'VOICE_PERMISSION_RESTORED',createdAt:range},_count:{_all:true}}),
    tx.voiceReportCase.count({where:{firstReportedAt:range}}),
    tx.voiceReport.groupBy({by:['reporterId'],where:{createdAt:range},_count:{_all:true}}),
    tx.voiceReport.count({where:{createdAt:range}}),
    tx.voiceReportCase.groupBy({by:['status'],where:{decisionAt:range},_count:{_all:true}}),
    tx.voiceReportCase.count({where:{status:'PENDING'}}),
    tx.voiceUploadAttempt.aggregate({where:{verifiedBytes:{not:null},storageDeletedAt:null},_sum:{verifiedBytes:true}}),
    tx.voiceTranscriptionAttempt.count({where:{createdAt:range}}),
    tx.voiceTranscriptionAttempt.count({where:{createdAt:range,status:'FAILED'}}),
    tx.voicePermissionState.aggregate({_max:{updatedAt:true}})])
   const currentSeconds=Object.fromEntries([0,15,30,45,60].map(stage=>[stage,currentGroups.find(x=>x.currentSeconds===stage)?._count._all??0]))
   currentSeconds[0]+=blocked
   const longSeconds=Object.fromEntries([0,15,30,45,60].map(stage=>[stage,long.find(x=>x.longQualificationSeconds===stage)?._count._all??0]))
   return {voiceCommentCount:sent._count._all,participants:participants.length,durationMs:sent._sum.durationMs??0,averageDurationMs:sent._avg.durationMs??0,plays,
    permissions:{currentSeconds,longSeconds,allAccounts,knownAccounts,unconfirmedAccounts:Math.max(0,allAccounts-knownAccounts),blockedOrSanctioned:blocked,lastReconciledAt:lastState._max.updatedAt},
    downgradedUsers:advancedLocked,recoveringUsers:advancedLocked,restoredUsers:restored.length,reportCases,reporters:reporters.length,reportEvents,
    confirmed:decisions.find(x=>x.status==='CONFIRMED')?._count._all??0,dismissed:decisions.find(x=>x.status==='DISMISSED')?._count._all??0,reversed:decisions.find(x=>x.status==='REVERSED')?._count._all??0,pending,
    activePenalty:{day1:activePenalty.filter(x=>!x.penaltyPermanent&&x.effectiveViolationCount===1).reduce((n,x)=>n+x._count._all,0),day7:activePenalty.filter(x=>!x.penaltyPermanent&&x.effectiveViolationCount===2).reduce((n,x)=>n+x._count._all,0),day30:activePenalty.filter(x=>!x.penaltyPermanent&&x.effectiveViolationCount===3).reduce((n,x)=>n+x._count._all,0),permanent:activePenalty.filter(x=>x.penaltyPermanent).reduce((n,x)=>n+x._count._all,0)},
    verifiedStorageBytes:storage._sum.verifiedBytes??0,transcriptionAttempts:recognition,transcriptionFailures,transcriptionFailureRate:recognition?transcriptionFailures/recognition:0}
  },{isolationLevel:'RepeatableRead',timeout:15_000,maxWait:3000})
  return NextResponse.json({ok:true,scope:p.scope,start:p.start,end:p.end,timeZone:'Asia/Shanghai',data},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-statistics]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_STATISTICS_UNAVAILABLE'},{status:503,headers})}
}
