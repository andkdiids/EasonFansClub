import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin,requireRequestAdmin,enforceApiRateLimit } from '@/lib/security'
import { decideVoiceReport } from '@/lib/voice-comment-moderation'
import { VoiceResourceError } from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function POST(request:Request,{params}:{params:Promise<{caseId:string}>}){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestAdmin(request,'voice_review');if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/admin/voice-comments/review',ip:{limit:120,windowSeconds:60},user:{limit:30,windowSeconds:60}});if(limited)return limited
 try{
  const body=await request.json().catch(()=>null),{caseId}=await params
  if(!['PREVIEW','CONFIRM','DISMISS','HIDE'].includes(body?.action))return NextResponse.json({code:'VOICE_REVIEW_INVALID'},{status:400,headers})
  const result=await decideVoiceReport(guard.user,caseId,body.action,body.reason,body.previewToken)
  return NextResponse.json({ok:true,data:result},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({ok:false,code:error.code},{status:error.status,headers});console.error('[voice-review]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({ok:false,code:'VOICE_REVIEW_UNAVAILABLE'},{status:503,headers})}
}
