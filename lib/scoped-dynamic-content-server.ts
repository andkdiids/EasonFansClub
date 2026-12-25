import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { authorizeDynamicImageUpload,DynamicUploadBoundaryError,withOriginalDynamicGif } from './dynamic-image-upload-boundary'
import { type DynamicImageActor } from './dynamic-image-upload-policy'
import { uploadSiteImage } from './site-media-storage'
import { publicImageUrl } from './images'
import { dynamicUploadMessage } from './dynamic-image-original-validation'
import { dynamicContentDirectory,type ScopedDynamicPurpose } from './scoped-dynamic-content'
export async function uploadScopedContentGif(request:Request,actor:DynamicImageActor,scope:ScopedDynamicPurpose){
  const reply=(code:string,status:number,message:string)=>NextResponse.json({code,message},{status,headers:{'Cache-Control':'private, no-store'}})
  if(actor.id!==scope.ownerId)return reply('DYNAMIC_UPLOAD_FORBIDDEN',403,'当前账号未获得对应上传权限')
  const post=scope.kind==='post'
  try{
    const auth=await authorizeDynamicImageUpload(actor,post?'post':'comment',{format:'gif',animated:true},post?'validated-post-composer':'validated-forum-reply')
    if(auth.decision.action==='deny')return reply(auth.decision.code,403,dynamicUploadMessage(auth.decision.code))
    const form=await request.formData(),file=form.get('file')
    if(!file||typeof file==='string'||file.size<14||file.size>20*1024*1024||Array.from(form.keys()).length!==1)return reply('INVALID_FILE',400,'请选择不超过 20MB 的 GIF 文件')
    const bytes=Buffer.from(await file.arrayBuffer())
    if(!/^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii')))return reply('INVALID_FILE',415,'文件内容不是 GIF')
    const url=publicImageUrl(await withOriginalDynamicGif(actor,post?'post':'comment',dynamicContentDirectory(scope,randomUUID()),bytes,auth,async original=>{
      try{return await uploadSiteImage(original)}catch{throw new DynamicUploadBoundaryError('UPLOAD_FAILED',502,'图片上传失败，请稍后重试')}
    }))
    return url?NextResponse.json({url,mimeType:'image/gif'},{headers:{'Cache-Control':'private, no-store'}}):reply('UPLOAD_FAILED',502,'图片上传失败，请稍后重试')
  }catch(e){
    if(e instanceof DynamicUploadBoundaryError)return reply(e.code,e.status,e.message)
    return reply('INVALID_FILE',400,'GIF 文件无法完整解码，请重新选择')
  }
}
