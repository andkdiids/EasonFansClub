import {requireRequestAdmin,enforceApiRateLimit} from '@/lib/security'
import {readVoiceEvidence} from '@/lib/voice-comment-moderation'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization','X-Content-Type-Options':'nosniff'}
export async function GET(request:Request,{params}:{params:Promise<{caseId:string}>}){
 const guard=await requireRequestAdmin(request,'voice_review');if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/admin/voice-comments/evidence',ip:{limit:120,windowSeconds:60},user:{limit:60,windowSeconds:60}});if(limited)return limited
 try{const {caseId}=await params,bytes=await readVoiceEvidence(guard.user,caseId);return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':'audio/mp4','Content-Length':String(bytes.length)}})}
 catch(error){if(error instanceof VoiceResourceError)return new Response(null,{status:error.status,headers});console.error('[voice-evidence]',{name:error instanceof Error?error.name:'UNKNOWN'});return new Response(null,{status:503,headers})}
}
