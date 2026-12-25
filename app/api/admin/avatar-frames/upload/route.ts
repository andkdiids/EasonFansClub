import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { validateAvatarFramePng, AvatarFrameImageError } from '@/lib/avatar-frame-image-validation'
import { AVATAR_FRAME_MAX_FILE_SIZE } from '@/lib/avatar-frame'
import { describeCosError, missingCosConfig, uploadToCos, getCosUrl } from '@/lib/tencent-cos'
import { requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'
import { authorizeDynamicImageUpload, withOriginalDynamicGif, DynamicUploadBoundaryError } from '@/lib/dynamic-image-upload-boundary'
import { dynamicUploadMessage } from '@/lib/dynamic-image-original-validation'
import { issueAvatarFrameGifReceipt } from '@/lib/avatar-frame-gif-receipt'
import { ImageNormalizeError } from '@/lib/image-webp'

export const runtime = 'nodejs'

/**
 * 后台上传头像框 PNG。
 * 安全要求：真实字节必须是 PNG、必须有 Alpha 透明通道、尺寸与大小受限，
 * 且只接受上传文件本身——不允许客户端传入任意外部图片地址。
 */
export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response

  const missing = missingCosConfig()
  if (missing.length) {
    console.error('[avatar-frame.upload] COS config missing', missing)
    return NextResponse.json({ message: `腾讯云 COS 配置缺失：${missing.join('、')}` }, { status: 500 })
  }

  const formData = await request.formData().catch(() => null)
  if (!formData) return NextResponse.json({ message: '表单解析失败，请使用 multipart/form-data 上传' }, { status: 400 })
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ message: '请选择头像框 PNG 文件' }, { status: 400 })
  const particle = formData.get('purpose') === 'particle'
  const signature=Buffer.from(await file.slice(0,6).arrayBuffer()).toString('ascii')
  const gif=!particle&&(signature==='GIF87a'||signature==='GIF89a')
  if(gif){
    if(file.size>10*1024*1024)return NextResponse.json({message:'GIF 超出当前同步上传安全预算，原图未被压缩'},{status:413})
    try{
      const auth=await authorizeDynamicImageUpload(guard.user,'avatar-frame',{format:'gif',animated:true})
      if(auth.decision.action==='deny')return NextResponse.json({code:auth.decision.code,message:dynamicUploadMessage(auth.decision.code)},{status:403})
      const bytes=Buffer.from(await file.arrayBuffer())
      const result=await withOriginalDynamicGif(guard.user,'avatar-frame','avatar-frames/'+guard.user.id+'/'+randomUUID(),bytes,auth,async(original,facts)=>{
        const expectedUrl=getCosUrl(original.key)
        const receipt=issueAvatarFrameGifReceipt({owner:guard.user.id,key:original.key,url:expectedUrl})
        if(!receipt)throw new DynamicUploadBoundaryError('DYNAMIC_RECEIPT_UNAVAILABLE',503,'暂时无法确认头像框素材授权')
        const url=await uploadToCos(original)
        if(url!==expectedUrl)throw new DynamicUploadBoundaryError('DYNAMIC_RECEIPT_UNAVAILABLE',503,'暂时无法确认头像框素材授权')
        return {imageUrl:url,storageKey:original.key,width:facts.width,height:facts.height,hasAlpha:true,size:bytes.length,motionReceipt:receipt}
      })
      return NextResponse.json(result)
    }catch(error){
      if(error instanceof DynamicUploadBoundaryError)return NextResponse.json({code:error.code,message:error.message},{status:error.status})
      if(error instanceof ImageNormalizeError)return NextResponse.json({message:error.message},{status:422})
      return NextResponse.json({message:'头像框 GIF 上传失败，请稍后重试'},{status:502})
    }
  }
  if (file.size > AVATAR_FRAME_MAX_FILE_SIZE) {
    return NextResponse.json({ message: `头像框不能超过 ${Math.round(AVATAR_FRAME_MAX_FILE_SIZE / 1024 / 1024)}MB` }, { status: 413 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  let dimensions: {width:number;height:number}
  try { dimensions=await validateAvatarFramePng(buffer,particle ? 'particle' : 'frame') }
  catch(error){ return NextResponse.json({message:error instanceof Error?error.message:'图片校验失败'},{status:error instanceof AvatarFrameImageError?error.status:422}) }
  const {width,height}=dimensions

  // 透明覆盖层：保留原始像素与 Alpha，仅做通道校验后原样上传。
  const key = `${particle ? 'avatar-frame-particles' : 'avatar-frames'}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.png`
  let url: string
  try {
    url = await uploadToCos({ key, body: buffer, contentType: 'image/png' })
  } catch (error) {
    console.error('[avatar-frame.upload] cos failed', describeCosError(error))
    return NextResponse.json({ message: `头像框上传失败：${describeCosError(error)}` }, { status: 502 })
  }

  return NextResponse.json({
    imageUrl: url,
    storageKey: key,
    width,
    height,
    hasAlpha: true,
    size: file.size,
  })
}
