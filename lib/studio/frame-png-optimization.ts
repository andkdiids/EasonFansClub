import sharp from 'sharp'
import { AvatarFrameImageError, validateAvatarFramePng } from '@/lib/avatar-frame-image-validation'
/** Lossless only. Raw RGBA equality is mandatory; no palette quantization or resizing. */
export async function optimizeFramePng(bytes:Buffer){
 if(bytes.length>6*1024*1024)throw new AvatarFrameImageError('PNG过大，请选择较低输出分辨率',413)
 if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new AvatarFrameImageError('仅支持真实PNG',415)
 const image=sharp(bytes,{failOn:'error',limitInputPixels:2048*2048}),meta=await image.metadata()
 if(meta.format!=='png'||!meta.hasAlpha||!meta.width||meta.width!==meta.height||meta.width<128||meta.width>2048)throw new AvatarFrameImageError('PNG需为128–2048px正方形透明画布',422)
 const original=await image.clone().ensureAlpha().raw().toBuffer()
 const optimized=await image.clone().png({compressionLevel:9,adaptiveFiltering:true,palette:false}).toBuffer()
 const decoded=await sharp(optimized,{failOn:'error'}).ensureAlpha().raw().toBuffer()
 if(!original.equals(decoded))throw new AvatarFrameImageError('无损优化未能保留全部像素，请降低输出分辨率',422)
 const output=optimized.length<bytes.length?optimized:bytes
 await validateAvatarFramePng(output)
 return output
}
