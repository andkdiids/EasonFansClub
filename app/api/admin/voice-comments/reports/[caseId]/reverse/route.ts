import {NextResponse} from 'next/server'
import {requireRequestAdmin,rejectInvalidRequestOrigin} from '@/lib/security'
import {reverseVoiceViolation} from '@/lib/voice-comment-moderation'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function POST(request:Request,{params}:{params:Promise<{caseId:string}>}){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 const {caseId}=await params,body=await request.json().catch(()=>null)
 try{if(!['PREVIEW','REVERSE'].includes(body?.action))return NextResponse.json({code:'VOICE_REVIEW_INVALID'},{status:400,headers});return NextResponse.json({ok:true,data:await reverseVoiceViolation(guard.user,caseId,body.action,body.reason,body.previewToken)},{headers})}
 catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-reverse]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_REVIEW_UNAVAILABLE'},{status:503,headers})}
}
