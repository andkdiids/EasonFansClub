import { NextResponse } from 'next/server'
import { requireRequestUser,rejectInvalidRequestOrigin,enforceApiRateLimit } from '@/lib/security'
import { readBoundedFrameBody } from '@/lib/studio/frame-request'
import { optimizeFramePng } from '@/lib/studio/frame-png-optimization'
import { AvatarFrameImageError } from '@/lib/avatar-frame-image-validation'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export const runtime='nodejs'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/studio/avatar-frame/optimize',user:{limit:12,windowSeconds:60},ip:{limit:30,windowSeconds:60}});if(limited)return limited
 try{const output=await optimizeFramePng(await readBoundedFrameBody(request,6*1024*1024));return new Response(new Uint8Array(output),{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store',Vary:'Cookie, Authorization','X-Content-Type-Options':'nosniff'}})}catch(error){return NextResponse.json({message:error instanceof AvatarFrameImageError?error.message:'PNG优化未完成，请选择较低分辨率后重试。'},{status:error instanceof AvatarFrameImageError||error instanceof FrameMarketError?error.status:422})}
}
