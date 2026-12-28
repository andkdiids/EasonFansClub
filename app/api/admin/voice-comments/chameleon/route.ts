import {NextResponse} from 'next/server'
import type {Prisma} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {requireRequestAdmin,rejectInvalidRequestOrigin} from '@/lib/security'
import {assertFreshVoiceAdmin} from '@/lib/voice-comment-moderation'
import {parseChameleonPolicy} from '@/lib/voice-chameleon-policy'
import {CHAMELEON_CONFIG_ID,readChameleonConfig,versionChameleonPolicy,ChameleonError} from '@/lib/voice-chameleon-server'
import {readVoiceCommentConfig} from '@/lib/voice-comment-permission'
import {readVoiceBody,VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
const fail=(error:unknown)=>error instanceof ChameleonError||error instanceof VoiceResourceError?NextResponse.json({code:error.code},{status:error.status,headers}):NextResponse.json({code:'CHAMELEON_CONFIG_UNAVAILABLE'},{status:503,headers})
const ready=()=>process.env.VOICE_COMMENT_RUNTIME_ENABLED==='1'&&process.env.VOICE_COMMENT_RELEASE_READY==='1'
export async function GET(request:Request){
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 try{await assertFreshVoiceAdmin(prisma,guard.user,'voice_manage');return NextResponse.json({ok:true,data:await readChameleonConfig(prisma),releaseReady:ready()},{headers})}catch(e){return fail(e)}
}
export async function PATCH(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 try{
  const body=JSON.parse((await readVoiceBody(request,32*1024)).toString('utf8')),reason=typeof body?.reason==='string'?body.reason.trim():''
  if(!body||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<0||!reason||reason.length>1000)throw new ChameleonError('CHAMELEON_CONFIG_INVALID')
  let next;try{next=parseChameleonPolicy(body.policy)}catch{throw new ChameleonError('CHAMELEON_CONFIG_INVALID')}
  if(next.enabled&&!ready())throw new ChameleonError('CHAMELEON_RELEASE_NOT_READY',409)
  const data=await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM User WHERE id=${guard.user!.id} FOR UPDATE`
   await assertFreshVoiceAdmin(tx,guard.user!,'voice_manage')
   const voice=await readVoiceCommentConfig(tx)
   if(next.enabled&&(!voice.enabled||!voice.policy.reportEnabled))throw new ChameleonError('CHAMELEON_RELEASE_NOT_READY',409)
   await tx.$queryRaw`SELECT id FROM ChameleonVoiceConfig WHERE id=${CHAMELEON_CONFIG_ID} FOR UPDATE`
   const old=await readChameleonConfig(tx)
   if(old.version!==body.expectedVersion)throw new ChameleonError('CHAMELEON_CONFIG_STALE',409)
   const version=old.version+1,policy=versionChameleonPolicy(old.policy,next,Math.max(1,version))
   const values={version,policy:JSON.parse(JSON.stringify(policy)) as Prisma.InputJsonValue,updatedById:guard.user!.id}
   if(old.version===0)await tx.chameleonVoiceConfig.create({data:{id:CHAMELEON_CONFIG_ID,...values}})
   else if((await tx.chameleonVoiceConfig.updateMany({where:{id:CHAMELEON_CONFIG_ID,version:old.version},data:values})).count!==1)throw new ChameleonError('CHAMELEON_CONFIG_STALE',409)
   await tx.adminAction.create({data:{action:'UPDATE_SETTING',adminId:guard.user!.id,operationType:'VOICE_CHAMELEON_CONFIG',targetType:'VOICE_CHAMELEON_CONFIG',targetId:CHAMELEON_CONFIG_ID,reason,metadata:{before:old,after:{version,policy}} as unknown as Prisma.InputJsonValue}})
   return {version,policy}
  },{timeout:10_000,maxWait:3000})
  return NextResponse.json({ok:true,data,releaseReady:ready()},{headers})
 }catch(e){return fail(e)}
}