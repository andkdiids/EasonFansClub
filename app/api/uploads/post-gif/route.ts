import { enforceApiRateLimit,requireRequestUser,rejectInvalidRequestOrigin } from '@/lib/security'
import { uploadScopedContentGif } from '@/lib/scoped-dynamic-content-server'
import { NextResponse } from 'next/server'
export const runtime='nodejs'
export async function POST(request:Request){
  const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
  const guard=await requireRequestUser(request);if(!guard.user)return guard.response
  const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/uploads/post-gif',ip:{limit:60,windowSeconds:3600},user:{limit:30,windowSeconds:3600}},'图片上传过于频繁，请稍后再试')
  if(limited)return limited
  if(!/^multipart\/form-data\s*(?:;|$)/i.test(request.headers.get('content-type')||''))return NextResponse.json({code:'INVALID_MULTIPART'},{status:400})
  return uploadScopedContentGif(request,guard.user,{kind:'post',ownerId:guard.user.id})
}
