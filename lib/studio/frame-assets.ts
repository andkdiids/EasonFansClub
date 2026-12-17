import { framePerceptualHash } from '@/lib/studio/frame-similarity'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { prisma } from '@/lib/prisma'
import { uploadPrivateSiteImage } from '@/lib/site-media-storage'
import { AvatarFrameImageError, validateAvatarFramePng } from '@/lib/avatar-frame-image-validation'
import { AVATAR_FRAME_MAX_FILE_SIZE } from '@/lib/avatar-frame'

/** Enforce the byte limit while reading, even when Content-Length is missing or forged. */
export async function readFrameUploadForm(request:Request, files: 1 | 2 = 1){
  const contentType=request.headers.get('content-type')||''
  if(!contentType.toLowerCase().startsWith('multipart/form-data;'))throw new AvatarFrameImageError('请使用文件上传表单',400)
  const reader=request.body?.getReader();if(!reader)throw new AvatarFrameImageError('请选择图片文件',400)
  const chunks:Uint8Array[]=[];let length=0
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>files*AVATAR_FRAME_MAX_FILE_SIZE+65536){await reader.cancel();throw new AvatarFrameImageError('图片上传请求过大',413)}chunks.push(value)}}finally{reader.releaseLock()}
  const bytes=Buffer.concat(chunks.map(c=>Buffer.from(c)),length)
  try{return await new Request(request.url,{method:'POST',headers:{'content-type':contentType},body:new Uint8Array(bytes)}).formData()}catch{throw new AvatarFrameImageError('上传表单无法解析',400)}
}
export async function storePrivateFrameAsset(ownerId:string,file:File,purpose:'ORIGINAL'|'DECORATION'|'FINAL'){
  if(!file.size||file.size>AVATAR_FRAME_MAX_FILE_SIZE)throw new AvatarFrameImageError('素材需为不超过2MB的图片',413)
  const bytes=Buffer.from(await file.arrayBuffer());let width:number,height:number,mime:string
  if(purpose==='FINAL'){
    const checked=await validateAvatarFramePng(bytes);width=checked.width;height=checked.height;mime='image/png'
  }else{
    try{
      const metadata=await sharp(bytes,{failOn:'error',limitInputPixels:40000000}).metadata()
      if(!['png','jpeg','webp'].includes(metadata.format||''))throw new AvatarFrameImageError('仅支持真实PNG、JPEG或WebP',415)
      if(purpose==='DECORATION'&&(metadata.format!=='png'||!metadata.hasAlpha))throw new AvatarFrameImageError('挂件必须是带Alpha通道的PNG',422)
      if(!metadata.width||!metadata.height)throw new AvatarFrameImageError('图片尺寸无效',422)
      await sharp(bytes,{failOn:'error',limitInputPixels:40000000}).raw().toBuffer()
      width=metadata.width;height=metadata.height;mime='image/'+metadata.format
    }catch(error){if(error instanceof AvatarFrameImageError)throw error;throw new AvatarFrameImageError('图片数据无法完整解码或像素过大',422)}
  }
  const perceptualHash=purpose==='FINAL'?await framePerceptualHash(bytes):null
  const id=randomUUID(),owner=createHash('sha256').update(ownerId).digest('hex').slice(0,24),sha256=createHash('sha256').update(bytes).digest('hex')
  const extension=mime==='image/jpeg'?'jpg':mime==='image/webp'?'webp':'png'
  const storageKey=`avatar-frame-studio-private/${owner}/${id}.${extension}`
  // Reserve before COS: abandoned uploads remain discoverable by the orphan cleanup job.
  const asset=await prisma.frameMarketAsset.create({data:{id,ownerId,storageKey,sha256,perceptualHash,purpose,width,height,bytes:bytes.length}})
  await uploadPrivateSiteImage({key:storageKey,body:bytes,contentType:mime})
  return {id:asset.id,purpose,width,height,bytes:bytes.length,url:`/api/studio/frame-assets/${id}`}
}
