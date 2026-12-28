import {NextResponse} from 'next/server'
import type{Prisma} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin} from '@/lib/security'
import {assertFreshVoiceAdmin} from '@/lib/voice-comment-moderation'
import {readChameleonConfig} from '@/lib/voice-chameleon-server'
import {getBeijingDateKey,shiftBeijingDateKey} from '@/lib/beijing-time'
import {getShanghaiWeekKey} from '@/lib/community-rewards'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 try{
  await assertFreshVoiceAdmin(prisma,guard.user,'voice_manage')
  const scope=new URL(request.url).searchParams.get('scope')||'TODAY',now=new Date(),today=getBeijingDateKey(now)
  const start=scope==='ALL'?null:scope==='WEEK'?getShanghaiWeekKey(now):scope==='MONTH'?today.slice(0,7)+'-01':today
  if(!['TODAY','WEEK','MONTH','ALL'].includes(scope))return NextResponse.json({code:'CHAMELEON_STATISTICS_RANGE_INVALID'},{status:400,headers})
  const range:Prisma.DateTimeFilter={...(start?{gte:new Date(start+'T00:00:00+08:00')}:{}),lt:new Date(shiftBeijingDateKey(today,1)+'T00:00:00+08:00')}
  const data=await prisma.$transaction(async tx=>{
   const {policy}=await readChameleonConfig(tx),sent:Prisma.VoiceCommentResourceWhereInput={originalReplyId:{not:null},attachedAt:range}
   const groups=await tx.voiceCommentResource.groupBy({by:['ownerId','chameleonEffectId'],where:sent,_count:{_all:true}})
   const events=await tx.chameleonVoiceProcessingEvent.groupBy({by:['effectId','succeeded'],where:{createdAt:range},_avg:{processingMs:true},_count:{_all:true}})
   const total=groups.reduce((n,g)=>n+g._count._all,0),processed=groups.filter(g=>g.chameleonEffectId!==null),changed=processed.reduce((n,g)=>n+g._count._all,0)
   const acc:Prisma.UserWhereInput={isDeleted:false,Profile:{isNot:null},status:{in:['ACTIVE','MUTED','BANNED']}}
   const rows=await Promise.all(policy.effects.map(async effect=>{
    const id=effect.id==='original'?null:effect.id,matching=groups.filter(g=>g.chameleonEffectId===id),count=matching.reduce((n,g)=>n+g._count._all,0)
    const resource={chameleonEffectId:id,originalReplyId:{not:null}}
    const [unlocked,reports,confirmed]=await Promise.all([
     tx.user.count({where:{...acc,OR:[{role:{in:['ADMIN','SUPER_ADMIN']}},{VoicePermissionState:{is:{highestUnlockedSeconds:{gte:effect.unlockSeconds}}}}]}}),
     tx.voiceReportCase.count({where:{Resource:{is:resource},firstReportedAt:range}}),
     tx.voiceReportCase.count({where:{Resource:{is:resource},status:'CONFIRMED',decisionAt:range}})
    ])
    const matchingEvents=events.filter(e=>e.effectId===effect.id),attempts=matchingEvents.reduce((n,e)=>n+e._count._all,0),successes=matchingEvents.filter(e=>e.succeeded).reduce((n,e)=>n+e._count._all,0)
    const processingMs=attempts?matchingEvents.reduce((n,e)=>n+(e._avg.processingMs??0)*e._count._all,0)/attempts:0
    return {id:effect.id,name:effect.name,count,users:matching.length,share:total?count/total:0,unlocked,reports,confirmed,clientAttempts:attempts,clientSuccesses:successes,clientFailures:attempts-successes,clientSuccessRate:attempts?successes/attempts:null,clientAverageProcessingMs:Math.round(processingMs)}
   }))
   return {total,original:total-changed,changed,changedUsers:new Set(processed.map(x=>x.ownerId)).size,rows}
  },{isolationLevel:'RepeatableRead',timeout:15_000,maxWait:3000})
  return NextResponse.json({ok:true,data,scope,start,end:today,timeZone:'Asia/Shanghai',processingMetrics:'CLIENT_REPORTED_NOT_PUBLICATION'},{headers})
 }catch{return NextResponse.json({code:'CHAMELEON_STATISTICS_UNAVAILABLE'},{status:503,headers})}
}