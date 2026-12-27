import {NextResponse} from 'next/server'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin,rejectInvalidRequestOrigin} from '@/lib/security'
import {assertFreshVoiceAdmin} from '@/lib/voice-comment-moderation'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
import {getBeijingDateKey} from '@/lib/beijing-time'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
const fail=(error:unknown)=>{if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-exemption]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_EXEMPTION_UNAVAILABLE'},{status:503,headers})}
function validDate(value:unknown):value is string{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T00:00:00+08:00');return Number.isFinite(d.getTime())&&getBeijingDateKey(d)===value}
export async function GET(request:Request){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({code:'VOICE_COMMENT_DISABLED'},{status:404,headers})
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 try{await assertFreshVoiceAdmin(prisma,guard.user,'voice_manage');const u=new URL(request.url),page=Math.min(500,Math.max(1,Number(u.searchParams.get('page'))||1));if(!Number.isInteger(page))throw new VoiceResourceError('VOICE_EXEMPTION_INVALID',400)
  const [rows,total]=await Promise.all([prisma.voiceActivityExemption.findMany({orderBy:[{dateKey:'desc'},{id:'desc'}],skip:(page-1)*20,take:20}),prisma.voiceActivityExemption.count()])
  const groups=await prisma.voiceActivityExemptionApplication.groupBy({by:['exemptionId','status'],where:{exemptionId:{in:rows.map(x=>x.id)}},_count:{_all:true}})
  const ids=[...new Set(rows.flatMap(x=>x.userId?[x.userId,x.operatorId]:[x.operatorId]))],users=await prisma.user.findMany({where:{id:{in:ids}},select:{id:true,uid:true,nickname:true}}),names=new Map(users.map(x=>[x.id,{uid:x.uid,nickname:x.nickname}]))
  return NextResponse.json({ok:true,page,total,items:rows.map(row=>({id:row.id,dateKey:row.dateKey,scope:row.userId?'USER':'ALL',subject:row.userId?names.get(row.userId)??null:null,operator:names.get(row.operatorId)??null,reason:row.reason,createdAt:row.createdAt,revokedAt:row.revokedAt,counts:Object.fromEntries(groups.filter(g=>g.exemptionId===row.id).map(g=>[g.status,g._count._all]))}))},{headers})
 }catch(error){return fail(error)}
}
export async function POST(request:Request){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({code:'VOICE_COMMENT_DISABLED'},{status:404,headers})
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 const body=await request.json().catch(()=>null),reason=typeof body?.reason==='string'?body.reason.trim():''
 if(!body||!validDate(body.dateKey)||!['ALL','USER'].includes(body.scope)||body.confirmation!=='CONFIRM_VOICE_OUTAGE'||!reason||reason.length>1000||body.scope==='USER'&&(!Number.isSafeInteger(body.uid)||body.uid<=0))return NextResponse.json({code:'VOICE_EXEMPTION_INVALID'},{status:400,headers})
 const now=new Date(),today=getBeijingDateKey(now)
 if(body.dateKey>today)return NextResponse.json({code:'VOICE_EXEMPTION_FUTURE_DATE'},{status:400,headers})
 try{
  const data=await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM User WHERE id=${guard.user!.id} FOR UPDATE`
   await assertFreshVoiceAdmin(tx,guard.user!,'voice_manage')
   const actor=await tx.user.findUniqueOrThrow({where:{id:guard.user!.id},select:{role:true}})
   if(body.scope==='ALL'&&actor.role!=='SUPER_ADMIN')throw new VoiceResourceError('VOICE_EXEMPTION_GLOBAL_FORBIDDEN',403)
   await tx.$queryRaw`SELECT id FROM VoiceCommentConfig WHERE id='VOICE_COMMENT_V1' FOR UPDATE`
   const config=await tx.voiceCommentConfig.findUnique({where:{id:'VOICE_COMMENT_V1'}})
   if(!config?.activatedAt||body.dateKey<getBeijingDateKey(config.activatedAt))throw new VoiceResourceError('VOICE_EXEMPTION_BEFORE_ACTIVATION',409)
   const user=body.scope==='USER'?await tx.user.findUnique({where:{uid:body.uid},select:{id:true,isDeleted:true,createdAt:true}}):null
   if(body.scope==='USER'&&(!user||user.isDeleted||body.dateKey<getBeijingDateKey(user.createdAt)))throw new VoiceResourceError('VOICE_EXEMPTION_USER_NOT_FOUND',404)
   const scopeKey=user?'USER:'+user.id:'ALL',existing=await tx.voiceActivityExemption.findUnique({where:{dateKey_scopeKey:{dateKey:body.dateKey,scopeKey}}})
   if(existing){if(existing.reason!==reason||existing.revokedAt)throw new VoiceResourceError('VOICE_EXEMPTION_EXISTS',409);return {id:existing.id,replayed:true}}
   const row=await tx.voiceActivityExemption.create({data:{dateKey:body.dateKey,scopeKey,userId:user?.id??null,reason,operatorId:guard.user!.id}})
   await tx.adminAction.create({data:{action:'UPDATE_SETTING',adminId:guard.user!.id,operationType:'VOICE_ACTIVITY_EXEMPTION',targetType:'VOICE_ACTIVITY_EXEMPTION',targetId:row.id,reason,metadata:{dateKey:row.dateKey,scope:body.scope,userId:user?.id??null}}})
   return {id:row.id,replayed:false}
  },{timeout:10_000,maxWait:3000})
  return NextResponse.json({ok:true,data},{status:data.replayed?200:201,headers})
 }catch(error){return fail(error)}
}
