import {NextResponse} from 'next/server'
import type{Prisma} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin,rejectInvalidRequestOrigin} from '@/lib/security'
import {assertFreshVoiceAdmin} from '@/lib/voice-comment-moderation'
import {DEFAULT_VOICE_COMMENT_POLICY,parseVoiceCommentPolicy} from '@/lib/voice-comment-config'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'},id='VOICE_COMMENT_V1'
const ready=()=>process.env.VOICE_COMMENT_RUNTIME_ENABLED==='1'&&process.env.VOICE_COMMENT_RELEASE_READY==='1'
const defaultView=()=>({enabled:false,activatedAt:null,version:0,policy:DEFAULT_VOICE_COMMENT_POLICY})
export async function GET(request:Request){
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 try{await assertFreshVoiceAdmin(prisma,guard.user,'voice_manage');const row=await prisma.voiceCommentConfig.findUnique({where:{id}});return NextResponse.json({ok:true,data:row??defaultView(),releaseReady:ready()},{headers})}
 catch(error){return fail(error)}
}
function fail(error:unknown){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-config]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_CONFIG_UNAVAILABLE'},{status:503,headers})}
export async function PATCH(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 const body=await request.json().catch(()=>null),reason=typeof body?.reason==='string'?body.reason.trim():''
 if(!body||typeof body.enabled!=='boolean'||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<0||!reason||reason.length>1000)return NextResponse.json({code:'VOICE_CONFIG_INVALID'},{status:400,headers})
 let policy:ReturnType<typeof parseVoiceCommentPolicy>
 try{policy=parseVoiceCommentPolicy(body.policy)}catch{return NextResponse.json({code:'VOICE_CONFIG_INVALID'},{status:400,headers})}
 if(body.enabled&&(!ready()||!policy.reportEnabled))return NextResponse.json({code:'VOICE_RELEASE_GATE_CLOSED'},{status:409,headers})
 if(policy.transcriptionEnabled&&process.env.VOICE_COMMENT_TRANSCRIPTION_READY!=='1')return NextResponse.json({code:'VOICE_TRANSCRIPTION_UNAVAILABLE'},{status:409,headers})
 try{
  const data=await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM User WHERE id=${guard.user!.id} FOR UPDATE`
   await assertFreshVoiceAdmin(tx,guard.user!,'voice_manage')
   await tx.$queryRaw`SELECT id FROM VoiceCommentConfig WHERE id=${id} FOR UPDATE`
   const old=await tx.voiceCommentConfig.findUnique({where:{id}})
   if((old?.version??0)!==body.expectedVersion)throw new VoiceResourceError('VOICE_CONFIG_STALE',409)
   const config={enabled:body.enabled,policy:JSON.parse(JSON.stringify(policy)) as Prisma.InputJsonValue,version:(old?.version??0)+1,updatedById:guard.user!.id,activatedAt:old?.activatedAt??(body.enabled?new Date():null)}
   const saved=await tx.voiceCommentConfig.upsert({where:{id},create:{id,...config},update:config})
   await tx.adminAction.create({data:{action:'UPDATE_SETTING',adminId:guard.user!.id,operationType:'VOICE_COMMENT_CONFIG',targetType:'VOICE_COMMENT_CONFIG',targetId:id,reason,metadata:{before:old?{enabled:old.enabled,policy:old.policy,version:old.version,activatedAt:old.activatedAt?.toISOString()??null}:null,after:{enabled:saved.enabled,policy:saved.policy,version:saved.version,activatedAt:saved.activatedAt?.toISOString()??null}}}})
   return saved
  },{timeout:10_000,maxWait:3000})
  return NextResponse.json({ok:true,data,releaseReady:ready()},{headers})
 }catch(error){return fail(error)}
}
