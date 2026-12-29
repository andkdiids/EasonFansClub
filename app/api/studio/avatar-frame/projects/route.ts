import { readFrameJson } from '@/lib/studio/frame-request'
import { NextResponse } from 'next/server'
import { requireRequestUser, rejectInvalidRequestOrigin, enforceApiRateLimit } from '@/lib/security'
import { saveFrameDraft } from '@/lib/studio/frame-projects'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export const runtime='nodejs'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/studio/avatar-frame/projects',user:{limit:90,windowSeconds:60},ip:{limit:180,windowSeconds:60}});if(limited)return limited
 try{
  const body=await readFrameJson(request,300000)
  const project=await saveFrameDraft(guard.user.id,{projectId:typeof body.projectId==='string'?body.projectId:undefined,requestKey:typeof body.requestKey==='string'?body.requestKey:undefined,expectedVersion:typeof body.expectedVersion==='number'?body.expectedVersion:undefined,title:body.title,description:typeof body.description==='string'?body.description:undefined,document:body.document})
  return NextResponse.json({project},{headers:{'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}})
 }catch(error){return NextResponse.json({code:error instanceof FrameMarketError?error.code:'DRAFT_SAVE_FAILED'},{status:error instanceof FrameMarketError?error.status:400})}
}
