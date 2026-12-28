import {NextResponse} from 'next/server'
import type{Prisma} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin} from '@/lib/security'
import {assertFreshVoiceAdmin} from '@/lib/voice-comment-moderation'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({code:'VOICE_COMMENT_DISABLED'},{status:404,headers})
 try{
  await assertFreshVoiceAdmin(prisma,guard.user,'voice_manage')
  const q=new URL(request.url).searchParams,status=q.get('status')||'ACTIVE',search=(q.get('search')||'').trim().slice(0,80),page=Math.min(1000,Math.max(1,Math.trunc(Number(q.get('page'))||1))),pageSize=30,now=new Date()
  if(!['ACTIVE','TEMPORARY','PERMANENT','RELEASED','HISTORY','ALL'].includes(status))return NextResponse.json({code:'VOICE_RESTRICTION_FILTER_INVALID'},{status:400,headers})
  const users=search?await prisma.user.findMany({where:{OR:[{id:search},{nickname:{contains:search}},...(/^\d{1,9}$/.test(search)?[{uid:Number(search)}]:[])]},select:{id:true},take:300}):null
  const userFilter=users?{userId:{in:users.map(x=>x.id)}}:{}
  if(status==='HISTORY'){
   const [events,total]=await Promise.all([prisma.voiceRestrictionEvent.findMany({where:userFilter,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize}),prisma.voiceRestrictionEvent.count({where:userFilter})])
   const subjects=await prisma.user.findMany({where:{id:{in:[...new Set(events.flatMap(x=>[x.userId,x.actorId]))]}},select:{id:true,uid:true,nickname:true,avatarUrl:true}})
   const map=new Map(subjects.map(x=>[x.id,x]))
   return NextResponse.json({ok:true,items:events.map(event=>({...event,subject:map.get(event.userId)??null,actor:map.get(event.actorId)??null})),total,page,pageSize},{headers})
  }
  const active:Prisma.VoicePermissionStateWhereInput={OR:[{penaltyPermanent:true},{penaltyEndsAt:{gt:now}}]}
  const where:Prisma.VoicePermissionStateWhereInput={...userFilter,...(status==='ACTIVE'?active:status==='TEMPORARY'?{penaltyPermanent:false,penaltyEndsAt:{gt:now}}:status==='PERMANENT'?{penaltyPermanent:true}:status==='RELEASED'?{restrictionOrdinal:{gt:0},penaltyPermanent:false,OR:[{penaltyEndsAt:null},{penaltyEndsAt:{lte:now}}]}:{restrictionOrdinal:{gt:0}})}
  const [rows,total]=await Promise.all([prisma.voicePermissionState.findMany({where,orderBy:[{penaltyPermanent:'desc'},{penaltyEndsAt:'desc'},{userId:'asc'}],skip:(page-1)*pageSize,take:pageSize,include:{User:{select:{id:true,uid:true,nickname:true,avatarUrl:true}}}}),prisma.voicePermissionState.count({where})])
  return NextResponse.json({ok:true,items:rows,total,page,pageSize},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-restrictions.list]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_RESTRICTION_UNAVAILABLE'},{status:503,headers})}
}
