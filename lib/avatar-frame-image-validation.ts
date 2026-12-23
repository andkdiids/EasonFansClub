import sharp from 'sharp'
import { AVATAR_FRAME_MAX_FILE_SIZE, AVATAR_FRAME_MIN_SIZE, AVATAR_FRAME_MAX_SIZE } from '@/lib/avatar-frame'
export class AvatarFrameImageError extends Error {
  constructor(message:string,public status:number){super(message)}
}
/** Shared V1-compatible validation. Validated bytes are uploaded unchanged, never re-encoded. */
export async function validateAvatarFramePng(buffer:Buffer, purpose: "frame" | "particle" = "frame"){
  if(!buffer.length)throw new AvatarFrameImageError('请选择头像框 PNG 文件',400)
  if(purpose === 'particle' && buffer.length>524288)throw new AvatarFrameImageError('粒子 PNG 不超过 512KB',413)
  if(buffer.length>AVATAR_FRAME_MAX_FILE_SIZE)throw new AvatarFrameImageError('头像框不能超过 2MB',413)
  if(buffer.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new AvatarFrameImageError('文件内容不是合法的 PNG 图片',415)
  try{
    const metadata=await sharp(buffer,{failOn:'error',limitInputPixels:40000000}).metadata()
    if(metadata.format !== 'png')throw new AvatarFrameImageError('仅支持 PNG 格式的头像框素材',415)
    if(!metadata.hasAlpha)throw new AvatarFrameImageError('头像框 PNG 必须包含透明通道（Alpha）',422)
    const width=metadata.width||0,height=metadata.height||0
    if(purpose === 'frame' && width !== height)throw new AvatarFrameImageError(`头像框必须是正方形透明画布（当前 ${width}×${height}）`,422)
    if(width<AVATAR_FRAME_MIN_SIZE||width>AVATAR_FRAME_MAX_SIZE||height<AVATAR_FRAME_MIN_SIZE||height>AVATAR_FRAME_MAX_SIZE)throw new AvatarFrameImageError(`PNG 宽、高均需在128–2048px之间（当前 ${width}×${height}）`,422)
    // Metadata alone can accept a PNG with damaged/truncated pixel data.
    const decoded = sharp(buffer,{failOn:'error',limitInputPixels:40000000})
    if(purpose === 'particle') {
      if((await decoded.stats()).isOpaque)throw new AvatarFrameImageError('粒子 PNG 必须包含透明像素',422)
    } else await decoded.raw().toBuffer()
    return {width,height,hasAlpha:true as const}
  }catch(error){if(error instanceof AvatarFrameImageError)throw error;throw new AvatarFrameImageError('无法解析完整 PNG 像素数据',422)}
}
