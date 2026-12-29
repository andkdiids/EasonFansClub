import { NextResponse } from 'next/server'
import { requireRequestUser, rejectInvalidRequestOrigin, enforceApiRateLimit } from '@/lib/security'
import { readFrameUploadForm, storePrivateFrameAsset } from '@/lib/studio/frame-assets'
import { AvatarFrameImageError } from '@/lib/avatar-frame-image-validation'
export const runtime='nodejs'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/studio/frame-assets',ip:{limit:120,windowSeconds:60},user:{limit:60,windowSeconds:60}},'素材上传过于频繁，请稍后重试。此为请求保护，不限制投稿数量。');if(limited)return limited
 try{
  const form=await readFrameUploadForm(request),file=form.get('file'),purpose=form.get('purpose')
  if(!(file instanceof File)||!['ORIGINAL','DECORATION','FINAL'].includes(String(purpose)))return NextResponse.json({code:'INVALID_ASSET_UPLOAD',message:'请选择素材文件及用途'},{status:400})
  const asset=await storePrivateFrameAsset(guard.user.id,file,purpose as 'ORIGINAL'|'DECORATION'|'FINAL')
  return NextResponse.json({asset},{status:201,headers:{'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}})
 }catch(error){return NextResponse.json({code:error instanceof AvatarFrameImageError?'INVALID_IMAGE':'STORAGE_UNAVAILABLE',message:error instanceof AvatarFrameImageError?error.message:'素材暂时无法保存，请稍后重试'},{status:error instanceof AvatarFrameImageError?error.status:503})}
}
