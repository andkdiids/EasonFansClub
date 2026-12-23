import { readFrameJson } from '@/lib/studio/frame-request'
import { frameMarketMessage } from '@/lib/frame-market-messages'
import { NextResponse } from 'next/server'
import { requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'
import { reviewFrameSubmission } from '@/lib/studio/frame-review'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export const runtime='nodejs'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireAdmin('avatar_frame_manage');if(!guard.user)return guard.response
 try{const body=await readFrameJson(request);if(typeof body.submissionId!=='string'||!['APPROVED','REJECTED'].includes(body.decision))return NextResponse.json({code:'INVALID_REVIEW'},{status:400});const choice=body.replacement
 if(choice!==undefined&&(!choice||typeof choice!=='object'||Array.isArray(choice)||typeof (choice as Record<string,unknown>).expectedActiveSubmissionId!=='string'||!/^[A-Za-z0-9_-]{1,191}$/.test(String((choice as Record<string,unknown>).expectedActiveSubmissionId))||typeof (choice as Record<string,unknown>).preserveEffects!=='boolean'))return NextResponse.json({code:'INVALID_REPLACEMENT_OPTIONS'},{status:400})
 const result=await reviewFrameSubmission(guard.user.id,body.submissionId,body.decision,typeof body.reason==='string'?body.reason:'',{replacement:choice as {expectedActiveSubmissionId:string;preserveEffects:boolean}|undefined});return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}})}catch(error){return NextResponse.json({code:error instanceof FrameMarketError?error.code:'REVIEW_FAILED',message:error instanceof FrameMarketError?frameMarketMessage(error.code):'审核暂未完成，可安全重试'},{status:error instanceof FrameMarketError?error.status:503})}
}
