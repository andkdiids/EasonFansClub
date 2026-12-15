import { parseTemplateEffects } from '@/lib/avatar-frame-effects-server'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin, sanitizeText } from '@/lib/security'
import { AVATAR_FRAME_LIMITS, isAvatarFrameValidityType, normalizeAvatarFramePlacement } from '@/lib/avatar-frame'
import { deleteFromCos } from '@/lib/tencent-cos'
import { avatarFrameAdminSelect, serializeAdminAvatarFrame } from '@/lib/avatar-frame-admin'

export const dynamic = 'force-dynamic'

const idPattern = /^[A-Za-z0-9_-]{1,191}$/

export async function PATCH(request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })

  const current = await prisma.avatarFrame.findUnique({ where: { id: frameId }, select: { id: true, imageUrl: true, storageKey: true } })
  if (!current) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ message: '参数无效' }, { status: 400 })
  const input = body as Record<string, unknown>
  const effects = parseTemplateEffects(input.effects)
  if (effects === null) return NextResponse.json({ message: '动态特效配置或粒子素材无效' }, { status: 400 })
  if ((!effects || Object.keys(input).some(k => k !== 'effects')) && await prisma.frameMarketProduct.findUnique({where:{avatarFrameId:frameId},select:{id:true}})) return NextResponse.json({code:'MARKET_FRAME_WORKFLOW_REQUIRED',message:'商城作品仅可调整特效'},{status:409})
  const data: Record<string, unknown> = effects ? { effects } : {}

  if (Object.prototype.hasOwnProperty.call(input, 'name')) {
    const name = sanitizeText(input.name, 80)
    if (!name) return NextResponse.json({ message: '请填写头像框名称' }, { status: 400 })
    data.name = name
  }
  if (Object.prototype.hasOwnProperty.call(input, 'description')) data.description = sanitizeText(input.description, 500) || null
  if (Object.prototype.hasOwnProperty.call(input, 'status')) {
    if (input.status !== 'ACTIVE' && input.status !== 'DISABLED') return NextResponse.json({ message: '状态无效' }, { status: 400 })
    data.status = input.status
  }
  if (Object.prototype.hasOwnProperty.call(input, 'sortOrder')) {
    data.sortOrder = Number.isSafeInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : 0
  }
  if (Object.prototype.hasOwnProperty.call(input, 'imageUrl')) {
    const imageUrl = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : ''
    const storageKey = typeof input.storageKey === 'string' ? input.storageKey.trim() : ''
    if (!imageUrl || !/^https?:\/\//.test(imageUrl) || !storageKey.startsWith('avatar-frames/')) {
      return NextResponse.json({ message: '请先通过后台上传透明 PNG 头像框' }, { status: 400 })
    }
    data.imageUrl = imageUrl
    data.storageKey = storageKey
  }
  const placement = normalizeAvatarFramePlacement({
    avatarScale: Number(input.avatarScale ?? 1),
    avatarOffsetX: Number(input.avatarOffsetX ?? 0),
    avatarOffsetY: Number(input.avatarOffsetY ?? 0),
    frameScale: Number(input.frameScale ?? 1),
  })
  if (Object.prototype.hasOwnProperty.call(input, 'avatarScale')) {
    data.avatarScale = Math.min(AVATAR_FRAME_LIMITS.avatarScale.max, Math.max(AVATAR_FRAME_LIMITS.avatarScale.min, placement.avatarScale))
  }
  if (Object.prototype.hasOwnProperty.call(input, 'avatarOffsetX')) data.avatarOffsetX = placement.avatarOffsetX
  if (Object.prototype.hasOwnProperty.call(input, 'avatarOffsetY')) data.avatarOffsetY = placement.avatarOffsetY
  if (Object.prototype.hasOwnProperty.call(input, 'frameScale')) {
    data.frameScale = Math.min(AVATAR_FRAME_LIMITS.frameScale.max, Math.max(AVATAR_FRAME_LIMITS.frameScale.min, placement.frameScale))
  }

  if (Object.prototype.hasOwnProperty.call(input, 'defaultValidityType')) {
    const type = isAvatarFrameValidityType(input.defaultValidityType) ? input.defaultValidityType : 'PERMANENT'
    data.defaultValidityType = type
    if (type === 'DAYS') {
      const days = Number(input.defaultValidityDays)
      if (!Number.isSafeInteger(days) || days <= 0 || days > 3650) return NextResponse.json({ message: '默认有效天数必须是 1-3650 的整数' }, { status: 400 })
      data.defaultValidityDays = days
      data.defaultExpiresAt = null
    } else if (type === 'FIXED_DATE') {
      const parsed = typeof input.defaultExpiresAt === 'string' ? new Date(input.defaultExpiresAt) : null
      if (!parsed || !Number.isFinite(parsed.getTime())) return NextResponse.json({ message: '请填写默认截止时间' }, { status: 400 })
      data.defaultValidityDays = null
      data.defaultExpiresAt = parsed
    } else {
      data.defaultValidityDays = null
      data.defaultExpiresAt = null
    }
  }

  const updated = await prisma.avatarFrame.update({ where: { id: frameId }, data, select: avatarFrameAdminSelect })
  // 素材被替换时清理旧对象；旧定义已无任何引用，删除历史对象不会影响发放记录。
  if (data.storageKey && current.storageKey && data.storageKey !== current.storageKey) {
    await deleteFromCos(current.storageKey).catch((error) => {
      console.error('[avatar-frame.update] delete old asset failed', { frameId, error })
    })
  }
  return NextResponse.json({ frame: serializeAdminAvatarFrame(updated) })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (await prisma.frameMarketProduct.findUnique({where:{avatarFrameId:frameId},select:{id:true}})) return NextResponse.json({code:'MARKET_FRAME_WORKFLOW_REQUIRED',message:'商城作品请在投稿审核及跳蚤市场管理中处理，不能直接替换已审核素材或删除交易关联定义'},{status:409})
  if (!idPattern.test(frameId)) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })

  const body = await request.json().catch(() => null) as { confirm?: unknown } | null
  // 删除必须二次确认，避免误删发放中的素材。
  if (body?.confirm !== true) return NextResponse.json({ message: '请二次确认后再删除头像框' }, { status: 400 })

  const frame = await prisma.avatarFrame.findUnique({
    where: { id: frameId },
    select: { id: true, storageKey: true, _count: { select: { UserAvatarFrame: true, ActivityReward: true } } },
  })
  if (!frame) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })
  if (frame._count.UserAvatarFrame > 0) {
    return NextResponse.json({ message: `该头像框已有 ${frame._count.UserAvatarFrame} 条发放记录，不能删除；可改为停用` }, { status: 409 })
  }
  if (frame._count.ActivityReward > 0) {
    return NextResponse.json({ message: '该头像框仍被活动奖励引用，请先解除活动配置' }, { status: 409 })
  }

  await prisma.avatarFrame.delete({ where: { id: frameId } })
  if (frame.storageKey) {
    await deleteFromCos(frame.storageKey).catch((error) => {
      console.error('[avatar-frame.delete] delete asset failed', { frameId, error })
    })
  }
  return NextResponse.json({ ok: true })
}
