import { requireRequestUser,enforceApiRateLimit } from '@/lib/security'
import { readVoicePlaybackBytes,resolveVoicePlayback,VoiceResourceError,voiceByteRange } from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
export const runtime='nodejs'
type Params={params:Promise<{resourceId:string}>}
const baseHeaders={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'}
async function serve(request:Request,{params}:Params,head:boolean){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return new Response(null,{status:404,headers:baseHeaders})
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const {resourceId}=await params,viewer={id:guard.user.id,role:guard.user.role}
 const limited=await enforceApiRateLimit(request,viewer.id,{endpoint:'/api/voice-comment/audio',ip:{limit:480,windowSeconds:60},user:{limit:180,windowSeconds:60}})
 if(limited)return limited
 let size=0
 try{
  const record=await resolveVoicePlayback(resourceId,viewer);size=record.fileSize
  const range=voiceByteRange(request.headers.get('range'),size)
  const headers=new Headers({...baseHeaders,'Content-Type':'audio/mp4','Content-Length':String(range?range.end-range.start+1:size)})
  if(range)headers.set('Content-Range','bytes '+range.start+'-'+range.end+'/'+size)
  if(head)return new Response(null,{status:range?206:200,headers})
  const bytes=await readVoicePlaybackBytes(resourceId,viewer)
  if(bytes.length!==size)throw new VoiceResourceError('VOICE_AUDIO_INTEGRITY_FAILED',503)
  const body=new Uint8Array(range?bytes.subarray(range.start,range.end+1):bytes)
  return new Response(body,{status:range?206:200,headers})
 }catch(error){
  if(error instanceof VoiceResourceError)return new Response(null,{status:error.status,headers:{...baseHeaders,...(error.status===416&&size?{'Content-Range':'bytes */'+size}:{})}})
  console.error('[voice-comment.playback]',{name:error instanceof Error?error.name:'UNKNOWN'})
  return new Response(null,{status:503,headers:baseHeaders})
 }
}
export const GET=(request:Request,params:Params)=>serve(request,params,false)
export const HEAD=(request:Request,params:Params)=>serve(request,params,true)
