import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { authorizeDynamicImageUpload,DynamicUploadBoundaryError,withOriginalDynamicGif } from './dynamic-image-upload-boundary'
import { type DynamicImageActor } from './dynamic-image-upload-policy'
import { uploadSiteImage } from './site-media-storage'
import { publicImageUrl } from './images'
import { dynamicUploadMessage } from './dynamic-image-original-validation'
import { concertDiscussionGifDirectory, type ConcertDiscussionMediaScope } from './concert-discussion'
const noStore={'Cache-Control':'private, no-store'}

export async function uploadConcertDiscussionGif(request:Request,actor:DynamicImageActor,scope:ConcertDiscussionMediaScope){
  const reply=(code:string,status:number,message:string)=>NextResponse.json({code,message},{status,headers:noStore})
  try{
    // The POST caller resolves event and show authorization from its actual database scope.
    // No user-supplied module, path or owner is accepted.
    const auth=await authorizeDynamicImageUpload(actor,'comment',{format:'gif',animated:true},'validated-concert-discussion')
    if(auth.decision.action==='deny')return reply(auth.decision.code,403,dynamicUploadMessage(auth.decision.code))
    const form=await request.formData()
    const file=form.get('file')
    if(!file||typeof file==='string'||file.size<14||file.size>10*1024*1024||Array.from(form.keys()).length!==1)return reply('INVALID_FILE',400,'请选择不超过 10MB 的 GIF 文件')
    const bytes=Buffer.from(await file.arrayBuffer())
    if(!/^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii')))return reply('INVALID_FILE',415,'文件内容不是 GIF')
    const directory=concertDiscussionGifDirectory(actor.id,scope,randomUUID())
    const url=publicImageUrl(await withOriginalDynamicGif(actor,'comment',directory,bytes,auth,async original=>{
      try{return await uploadSiteImage(original)}catch{throw new DynamicUploadBoundaryError('UPLOAD_FAILED',502,'图片上传失败，请稍后重试')}
    }))
    if(!url)return reply('UPLOAD_FAILED',502,'图片上传失败，请稍后重试')
    return NextResponse.json({url,mimeType:'image/gif'},{headers:noStore})
  }catch(e){
    if(e instanceof DynamicUploadBoundaryError)return reply(e.code,e.status,e.message)
    return reply('INVALID_FILE',400,'GIF 文件无法完整解码，请重新选择')
  }
}
