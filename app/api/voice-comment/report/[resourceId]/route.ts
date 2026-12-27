import { NextResponse } from 'next/server'
import { enforceApiRateLimit,rejectInvalidRequestOrigin,requireRequestUser } from '@/lib/security'
import { submitVoiceReport } from '@/lib/voice-comment-moderation'
import { VoiceResourceError } from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function POST(request:Request,{params}:{params:Promise<{resourceId:string}>}){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/voice-comment/report',ip:{limit:100,windowSeconds:600},user:{limit:20,windowSeconds:600}});if(limited)return limited
 try{
  const {resourceId}=await params,body=await request.json().catch(()=>null)
  const result=await submitVoiceReport(guard.user,resourceId,body?.reason,body?.description)
  return NextResponse.json({ok:true,...result,message:'已收到你的舉報，醫務部將進行審核。'},{headers})
 }catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({ok:false,code:error.code},{status:error.status,headers});console.error('[voice-report]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({ok:false,code:'VOICE_REPORT_UNAVAILABLE'},{status:503,headers})}
}
