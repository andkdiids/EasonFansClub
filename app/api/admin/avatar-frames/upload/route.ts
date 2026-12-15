import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { validateAvatarFramePng, AvatarFrameImageError } from '@/lib/avatar-frame-image-validation'
import { AVATAR_FRAME_MAX_FILE_SIZE } from '@/lib/avatar-frame'
import { describeCosError, missingCosConfig, uploadToCos } from '@/lib/tencent-cos'
import { requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'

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
  if (file.size > AVATAR_FRAME_MAX_FILE_SIZE) {
    return NextResponse.json({ message: `头像框不能超过 ${Math.round(AVATAR_FRAME_MAX_FILE_SIZE / 1024 / 1024)}MB` }, { status: 413 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  let dimensions: {width:number;height:number}
  try { dimensions=await validateAvatarFramePng(buffer) }
  catch(error){ return NextResponse.json({message:error instanceof Error?error.message:'图片校验失败'},{status:error instanceof AvatarFrameImageError?error.status:422}) }
  const {width,height}=dimensions

  // 透明覆盖层：保留原始像素与 Alpha，仅做通道校验后原样上传。
  const particle = formData.get('purpose') === 'particle'
  if (particle && (width > 512 || file.size > 524288 || (await sharp(buffer).stats()).isOpaque)) return NextResponse.json({message:'粒子需为含透明像素的 128–512px PNG，不超过 512KB'},{status:422})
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
