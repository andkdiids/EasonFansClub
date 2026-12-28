import {NextResponse} from 'next/server'
import {prisma} from '@/lib/prisma'
import {requireRequestUser,rejectInvalidRequestOrigin,enforceApiRateLimit} from '@/lib/security'
import {readVoiceBody,isVoiceIdentifier,VoiceResourceError} from '@/lib/voice-comment-resource'
import {readChameleonConfig} from '@/lib/voice-chameleon-server'
import {chameleonEffectUnlocked} from '@/lib/voice-chameleon-policy'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
const fail=(code:string,status:number)=>NextResponse.json({ok:false,code},{status,headers})
export async function POST(request:Request){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1'||process.env.VOICE_COMMENT_RELEASE_READY!=='1')return fail('VOICE_COMMENT_DISABLED',404)
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const ownerId=guard.user.id,limit=await enforceApiRateLimit(request,ownerId,{endpoint:'/api/voice-comment/chameleon/event',ip:{limit:180,windowSeconds:600},user:{limit:90,windowSeconds:600}});if(limit)return limit
 try{
  const body=JSON.parse((await readVoiceBody(request,4096)).toString('utf8'))
  if(!body||!isVoiceIdentifier(body.requestKey)||typeof body.effectId!=='string'||!Number.isSafeInteger(body.effectVersion)||typeof body.succeeded!=='boolean'||!Number.isSafeInteger(body.processingMs)||body.processingMs<0||body.processingMs>120000)return fail('CHAMELEON_EVENT_INVALID',400)
  const [{policy},account]=await Promise.all([readChameleonConfig(prisma),prisma.user.findUnique({where:{id:ownerId},select:{status:true,isDeleted:true,role:true,VoicePermissionState:{select:{highestUnlockedSeconds:true,currentSeconds:true,penaltyPermanent:true,penaltyEndsAt:true}}}})])
  const effect=policy.effects.find(e=>e.id===body.effectId&&e.version===body.effectVersion&&e.id!=='original'&&e.enabled),state=account?.VoicePermissionState
  if(!policy.enabled||!effect||!account||account.status!=='ACTIVE'||account.isDeleted||!state||!state.currentSeconds||state.penaltyPermanent||state.penaltyEndsAt&&state.penaltyEndsAt>new Date()||!chameleonEffectUnlocked(effect,state.highestUnlockedSeconds,account.role==='ADMIN'||account.role==='SUPER_ADMIN'))return fail('CHAMELEON_EFFECT_UNAVAILABLE',403)
  // An idempotent bounded self-reported processing result, never a publication or reward.
  const data={ownerId,requestKey:body.requestKey as string,effectId:effect.id,effectVersion:effect.version,succeeded:body.succeeded as boolean,processingMs:body.processingMs as number}
  const row=await prisma.chameleonVoiceProcessingEvent.upsert({where:{ownerId_requestKey:{ownerId,requestKey:data.requestKey}},create:data,update:{},select:{effectId:true,effectVersion:true,succeeded:true,processingMs:true}})
  if(row.effectId!==data.effectId||row.effectVersion!==data.effectVersion||row.succeeded!==data.succeeded||row.processingMs!==data.processingMs)return fail('CHAMELEON_EVENT_CONFLICT',409)
  return NextResponse.json({ok:true},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return fail(error.code,error.status);return fail('CHAMELEON_EVENT_UNAVAILABLE',503)}
}