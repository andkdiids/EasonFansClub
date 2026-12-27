import {NextResponse} from 'next/server'
import {prisma} from '@/lib/prisma'
import {requireRequestUser,enforceApiRateLimit,rejectInvalidRequestOrigin} from '@/lib/security'
import {isVoiceIdentifier,resolveVoicePlayback,VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function POST(request:Request,{params}:{params:Promise<{resourceId:string}>}){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/voice-comment/play',ip:{limit:240,windowSeconds:60},user:{limit:120,windowSeconds:60}});if(limited)return limited
 const {resourceId}=await params,body=await request.json().catch(()=>null)
 if(!isVoiceIdentifier(body?.requestKey))return NextResponse.json({code:'VOICE_PLAY_EVENT_INVALID'},{status:400,headers})
 try{
  const resource=await resolveVoicePlayback(resourceId,guard.user)
  const dedupeKey='voice:play:'+resource.id+':'+guard.user.id+':'+body.requestKey
  if(dedupeKey.length>191)return NextResponse.json({code:'VOICE_PLAY_EVENT_INVALID'},{status:400,headers})
  await prisma.voicePlaybackEvent.upsert({where:{dedupeKey},create:{dedupeKey,resourceId:resource.id,listenerId:guard.user.id},update:{}})
  return NextResponse.json({ok:true},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});return NextResponse.json({code:'VOICE_PLAY_EVENT_UNAVAILABLE'},{status:503,headers})}
}
