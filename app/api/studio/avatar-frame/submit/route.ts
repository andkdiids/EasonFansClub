import { readFrameJson } from '@/lib/studio/frame-request'
import { NextResponse } from 'next/server'
import { requireRequestUser,rejectInvalidRequestOrigin,enforceApiRateLimit } from '@/lib/security'
import { submitFrameProject } from '@/lib/studio/frame-projects'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/studio/avatar-frame/submit',user:{limit:30,windowSeconds:60},ip:{limit:90,windowSeconds:60}});if(limited)return limited
 try{const body=await readFrameJson(request,8192);if(typeof body.projectId!=='string'||typeof body.finalAssetId!=='string'||!Number.isInteger(body.expectedVersion))return NextResponse.json({code:'INVALID_SUBMISSION'},{status:400});const submission=await submitFrameProject(guard.user.id,{projectId:body.projectId,expectedVersion:body.expectedVersion,finalAssetId:body.finalAssetId,copyrightDeclaration:body.copyrightDeclaration,aiDeclaration:body.aiDeclaration});return NextResponse.json({submission},{headers:{'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}})}catch(error){return NextResponse.json({...(error instanceof FrameMarketError&&error.code==='AI_DECLARATION_REQUIRED'?{message:'请刷新页面或更新客户端后填写AI创作声明。'}:{}),code:error instanceof FrameMarketError?error.code:'SUBMISSION_FAILED'},{status:error instanceof FrameMarketError?error.status:400})}
}
