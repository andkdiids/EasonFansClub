import {NextResponse} from 'next/server'
import {requireRequestAdmin,rejectInvalidRequestOrigin} from '@/lib/security'
import {releaseVoiceRestriction} from '@/lib/voice-comment-moderation'
import {VoiceResourceError} from '@/lib/voice-comment-resource'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function POST(request:Request,{params}:{params:Promise<{userId:string}>}){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestAdmin(request,'voice_manage');if(!guard.user)return guard.response
 const {userId}=await params,body=await request.json().catch(()=>null)
 try{if(!['PREVIEW','RELEASE','RESET'].includes(body?.action))return NextResponse.json({code:'VOICE_RESTRICTION_INVALID'},{status:400,headers});return NextResponse.json({ok:true,data:await releaseVoiceRestriction(guard.user,userId,body.action,body.reason,body.requestKey,body.previewToken)},{headers})}
 catch(error){if(error instanceof VoiceResourceError)return NextResponse.json({code:error.code},{status:error.status,headers});console.error('[voice-restriction]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({code:'VOICE_RESTRICTION_UNAVAILABLE'},{status:503,headers})}
}
