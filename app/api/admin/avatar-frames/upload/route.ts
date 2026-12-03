import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import sharp, { type Metadata } from 'sharp'
import { AVATAR_FRAME_MAX_FILE_SIZE, AVATAR_FRAME_MAX_SIZE, AVATAR_FRAME_MIN_SIZE } from '@/lib/avatar-frame'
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
  // 用真实字节判断类型，扩展名与 Content-Type 都不可信。
  const signature = buffer.subarray(0, 8).toString('hex')
  if (signature !== '89504e470d0a1a0a') {
    return NextResponse.json({ message: '文件内容不是合法的 PNG 图片' }, { status: 415 })
  }

  let metadata: Metadata
  try {
    metadata = await sharp(buffer, { failOn: 'none', limitInputPixels: 40_000_000 }).metadata()
  } catch (error) {
    return NextResponse.json({ message: `无法解析 PNG：${error instanceof Error ? error.message : '未知错误'}` }, { status: 422 })
  }
  if (metadata.format !== 'png') return NextResponse.json({ message: '仅支持 PNG 格式的头像框素材' }, { status: 415 })
  if (!metadata.hasAlpha) return NextResponse.json({ message: '头像框 PNG 必须包含透明通道（Alpha）' }, { status: 422 })
  const width = metadata.width || 0
  const height = metadata.height || 0
  if (width !== height) return NextResponse.json({ message: `头像框必须是正方形透明画布（当前 ${width}×${height}）` }, { status: 422 })
  if (width < AVATAR_FRAME_MIN_SIZE || width > AVATAR_FRAME_MAX_SIZE) {
    return NextResponse.json({ message: `头像框尺寸需在 ${AVATAR_FRAME_MIN_SIZE}×${AVATAR_FRAME_MIN_SIZE} 到 ${AVATAR_FRAME_MAX_SIZE}×${AVATAR_FRAME_MAX_SIZE} 之间（当前 ${width}×${height}）` }, { status: 422 })
  }

  // 透明覆盖层：保留原始像素与 Alpha，仅做通道校验后原样上传。
  const key = `avatar-frames/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.png`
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
