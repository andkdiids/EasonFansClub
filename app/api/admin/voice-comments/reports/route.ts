import type{Prisma} from '@prisma/client'
import {NextResponse} from 'next/server'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin} from '@/lib/security'
import {assertFreshVoiceAdmin,voiceReportReasons} from '@/lib/voice-comment-moderation'
import {readVoiceCommentConfig} from '@/lib/voice-comment-permission'
import {nextConfirmedVoicePenalty} from '@/lib/voice-comment-policy'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
 const guard=await requireRequestAdmin(request,'voice_review');if(!guard.user)return guard.response
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({code:'VOICE_COMMENT_DISABLED'},{status:404,headers})
 try{
  await assertFreshVoiceAdmin(prisma,guard.user,'voice_review')
  const query=new URL(request.url).searchParams,status=query.get('status')||'PENDING',search=(query.get('search')||'').trim().slice(0,80),reason=query.get('reason')||''
  if(!['PENDING','CONFIRMED','DISMISSED','REVERSED','ALL'].includes(status)||reason&&!(voiceReportReasons as readonly string[]).includes(reason))return NextResponse.json({code:'VOICE_REVIEW_FILTER_INVALID'},{status:400,headers})
  const page=Math.min(1000,Math.max(1,Math.trunc(Number(query.get('page'))||1))),pageSize=30
  const start=query.get('start'),end=query.get('end'),from=start?new Date(start+'T00:00:00+08:00'):null,to=end?new Date(end+'T23:59:59.999+08:00'):null
  if(from&&!Number.isFinite(from.getTime())||to&&!Number.isFinite(to.getTime())||from&&to&&from>to)return NextResponse.json({code:'VOICE_REVIEW_FILTER_INVALID'},{status:400,headers})
  const matched=search?await prisma.user.findMany({where:{OR:[{id:search},{nickname:{contains:search}},...(/^\d{1,9}$/.test(search)?[{uid:Number(search)}]:[])]},select:{id:true},take:300}):[]
  const where:Prisma.VoiceReportCaseWhereInput={...(status!=='ALL'?{status}:{}),...(search?{OR:[{subjectUserId:{in:matched.map(x=>x.id)}},...(/^\d{1,9}$/.test(search)?[{subjectUid:Number(search)}]:[])]}:{}),...(reason?{Reports:{some:{reasonCode:reason}}}:{}),...(from||to?{firstReportedAt:{...(from?{gte:from}:{}),...(to?{lte:to}:{})}}:{})}
  const [rows,total,pending,config]=await Promise.all([
   prisma.voiceReportCase.findMany({where,orderBy:[{lastReportedAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize,select:{id:true,resourceId:true,originalReplyId:true,originalPostId:true,subjectUserId:true,subjectUid:true,status:true,reportCount:true,firstReportedAt:true,lastReportedAt:true,temporarilyHiddenAt:true,decisionAt:true,moderatorId:true,decisionReason:true,evidenceContext:true,evidencePurgedAt:true,evidenceExpiresAt:true,Resource:{select:{durationMs:true,waveform:true,transcriptionStatus:true,transcriptionText:true,chameleonEffectId:true,chameleonEffectVersion:true,chameleonEffectName:true}},Reports:{select:{reasonCode:true,description:true,createdAt:true},orderBy:{createdAt:'desc'},take:50}}}),
   prisma.voiceReportCase.count({where}),prisma.voiceReportCase.count({where:{status:'PENDING'}}),prisma.$transaction(tx=>readVoiceCommentConfig(tx))])
  const users=await prisma.user.findMany({where:{id:{in:rows.map(x=>x.subjectUserId)}},select:{id:true,uid:true,nickname:true,avatarUrl:true,VoicePermissionState:true}})
  const byId=new Map(users.map(user=>[user.id,user])),now=new Date()
  const items=rows.map(row=>{
   const user=byId.get(row.subjectUserId),state=user?.VoicePermissionState
   const active=state?.penaltyStartsAt&&(state.penaltyPermanent||state.penaltyEndsAt&&state.penaltyEndsAt>now)?{permanent:state.penaltyPermanent,startsAt:state.penaltyStartsAt,endsAt:state.penaltyEndsAt,confirmedCount:state.effectiveViolationCount}:null
   const expected=row.status==='PENDING'&&state?nextConfirmedVoicePenalty(active,state.effectiveViolationCount,now,config.policy.penaltyDays):null
   return {...row,subject:user?{id:user.id,uid:user.uid,nickname:user.nickname,avatarUrl:user.avatarUrl}:null,violationCount:state?.effectiveViolationCount??0,penalty:active,expectedPenalty:expected,evidenceUrl:row.evidencePurgedAt?null:'/api/admin/voice-comments/reports/'+row.id+'/evidence'}
  })
  return NextResponse.json({ok:true,items,total,pending,page,pageSize},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-review.list]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_REVIEW_UNAVAILABLE'},{status:503,headers})}
}
