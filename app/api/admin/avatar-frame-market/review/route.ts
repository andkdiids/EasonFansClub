import { frameMarketMessage } from '@/lib/frame-market-messages'
import { NextResponse } from 'next/server'
import { requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'
import { reviewFrameSubmission } from '@/lib/studio/frame-review'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export const runtime='nodejs'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireAdmin('avatar_frame_manage');if(!guard.user)return guard.response
 const raw=await request.text();if(raw.length>8192)return NextResponse.json({code:'BODY_TOO_LARGE'},{status:413})
 try{const body=JSON.parse(raw);if(typeof body.submissionId!=='string'||!['APPROVED','REJECTED'].includes(body.decision))return NextResponse.json({code:'INVALID_REVIEW'},{status:400});const result=await reviewFrameSubmission(guard.user.id,body.submissionId,body.decision,typeof body.reason==='string'?body.reason:'');return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}})}catch(error){return NextResponse.json({code:error instanceof FrameMarketError?error.code:'REVIEW_FAILED',message:error instanceof FrameMarketError?frameMarketMessage(error.code):'审核暂未完成，可安全重试'},{status:error instanceof FrameMarketError?error.status:503})}
}
