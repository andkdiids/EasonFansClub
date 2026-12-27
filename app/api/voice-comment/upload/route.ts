import { NextResponse } from 'next/server'
import { requireRequestUser,rejectInvalidRequestOrigin,enforceApiRateLimit } from '@/lib/security'
import { acquireVoiceUploadSlot,isVoiceIdentifier,readVoiceBody,uploadVoiceComment,voiceUploadPermission,VoiceResourceError } from '@/lib/voice-comment-resource'
import { VoicePermissionError } from '@/lib/voice-comment-permission'
import { VoiceAudioError } from '@/lib/voice-comment-audio'
export const dynamic='force-dynamic'
export const runtime='nodejs'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
const response=(code:string,status:number)=>NextResponse.json({ok:false,code},{status,headers})
export async function POST(request:Request){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return response('VOICE_COMMENT_DISABLED',404)
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const ownerId=guard.user.id
 const url=new URL(request.url),postId=url.searchParams.get('postId'),requestKey=url.searchParams.get('requestKey'),mime=request.headers.get('content-type')??''
 if(!isVoiceIdentifier(postId)||!isVoiceIdentifier(requestKey))return response('VOICE_UPLOAD_REQUEST_INVALID',400)
 const limited=await enforceApiRateLimit(request,ownerId,{endpoint:'/api/voice-comment/upload',ip:{limit:100,windowSeconds:600},user:{limit:20,windowSeconds:600}});if(limited)return limited
 let release:(()=>void)|undefined
 try{
  release=acquireVoiceUploadSlot(ownerId)
  const permission=await voiceUploadPermission(ownerId)
  const source=await readVoiceBody(request,permission.audioMaxBytes)
  const data=await uploadVoiceComment({ownerId,postId,requestKey,mime,source})
  return NextResponse.json({ok:true,data},{headers})
 }catch(error){
  if(error instanceof VoiceResourceError||error instanceof VoicePermissionError||error instanceof VoiceAudioError)return response(error.code,error.status)
  console.error('[voice-comment.upload]',{name:error instanceof Error?error.name:'UNKNOWN'})
  return response('VOICE_UPLOAD_TEMPORARILY_UNAVAILABLE',503)
 }finally{release?.()}
}
