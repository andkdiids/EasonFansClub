import { isDynamicAvatarFrameReference, verifyAvatarFrameGifReceipt } from '@/lib/avatar-frame-gif-receipt'
import { parseTemplateEffects } from '@/lib/avatar-frame-effects-server'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin, sanitizeText } from '@/lib/security'
import { AVATAR_FRAME_LIMITS, isAvatarFrameValidityType, normalizeAvatarFramePlacement } from '@/lib/avatar-frame'
import { withFrameTransactionRetry } from '@/lib/avatar-frame-market'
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

  const current = await prisma.avatarFrame.findUnique({ where: { id: frameId }, select: { id: true, imageUrl: true, storageKey: true, effects: true } })
  if (!current) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ message: '参数无效' }, { status: 400 })
  const input = body as Record<string, unknown>
  const effects = parseTemplateEffects(input.effects, { owner: guard.user.id, previous: current.effects })
  if (effects === null) return NextResponse.json({ message: '动态特效配置或粒子素材无效' }, { status: 400 })
  const market = await prisma.frameMarketProduct.findUnique({ where: { avatarFrameId: frameId }, select: { id: true, creatorId: true } })
  const listingChange = Object.hasOwn(input, 'marketListed')
  if (market && (Object.keys(input).some(key => !['effects', 'avatarOffsetX', 'avatarOffsetY', 'frameScale', 'avatarScale', 'marketListed'].includes(key)) ||
    (listingChange && (typeof input.marketListed !== 'boolean' || Object.keys(input).length !== 1)))) {
    return NextResponse.json({ code: 'MARKET_FRAME_WORKFLOW_REQUIRED', message: '商城作品可调整位置和特效；修改发布图请同时更新原稿' }, { status: 409 })
  }
  if (!market && listingChange) return NextResponse.json({ message: '不是商城作品' }, { status: 400 })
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
    if((imageUrl!==current.imageUrl||storageKey!==current.storageKey)&&isDynamicAvatarFrameReference(storageKey,imageUrl)&&!verifyAvatarFrameGifReceipt(input.motionReceipt,{owner:guard.user.id,key:storageKey,url:imageUrl}))return NextResponse.json({message:'GIF 头像框上传凭证无效，请重新上传'},{status:400})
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

  if (market) {
    const updated = await withFrameTransactionRetry(() => prisma.$transaction(async tx => {
      for (const id of [...new Set([guard.user!.id, market.creatorId])].sort()) {
        await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
      }
      await tx.$queryRaw`SELECT id FROM FrameMarketProduct WHERE id=${market.id} FOR UPDATE`
      const product = await tx.frameMarketProduct.findUnique({ where: { id: market.id }, select: { listed: true, violationDisabled: true, AvatarFrame: { select: { status: true, storageKey: true } } } })
      if (!product || (input.marketListed === true && (product.violationDisabled || product.AvatarFrame.status !== 'ACTIVE'))) return null
      if (listingChange) await tx.frameMarketProduct.update({ where: { id: market.id }, data: { listed: input.marketListed as boolean } })
      const frame = listingChange
        ? await tx.avatarFrame.findUniqueOrThrow({ where: { id: frameId }, select: avatarFrameAdminSelect })
        : await tx.avatarFrame.update({ where: { id: frameId }, data, select: avatarFrameAdminSelect })
      await tx.adminActionLog.create({ data: {
        adminId: guard.user!.id, targetUserId: market.creatorId,
        action: listingChange ? (input.marketListed ? 'FRAME_PRODUCT_LISTED' : 'FRAME_PRODUCT_UNLISTED') : 'FRAME_PRODUCT_RENDER_UPDATED',
        detail: listingChange ? { productId: market.id, frameId, before: product.listed, after: input.marketListed as boolean }
          : { productId: market.id, frameId, previousStorageKey: product.AvatarFrame.storageKey, storageKey: frame.storageKey, changedFields: Object.keys(data) },
      } })
      return frame
    }))
    if (!updated) return NextResponse.json({ message: '作品不可重新上架，请先检查违规状态或作品状态' }, { status: 409 })
    // The approved submission and prior COS objects remain immutable.
    return NextResponse.json({ frame: serializeAdminAvatarFrame(updated) })
  }
  const updated = await prisma.avatarFrame.update({ where: { id: frameId }, data, select: avatarFrameAdminSelect })
  // 素材被替换时清理旧对象；旧定义已无任何引用，删除历史对象不会影响发放记录。
  if (data.storageKey && current.storageKey && data.storageKey !== current.storageKey && !isDynamicAvatarFrameReference(current.storageKey)) {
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
  if (await prisma.frameMarketProduct.findUnique({where:{avatarFrameId:frameId},select:{id:true}})) return NextResponse.json({code:'MARKET_FRAME_WORKFLOW_REQUIRED',message:'已审核的商城作品不能永久删除；可以下架并保留投稿、交易和持有记录'},{status:409})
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

  const removed = await prisma.avatarFrame.deleteMany({ where: { id: frameId, seriesId: null } })
  if (!removed.count) return NextResponse.json({ message: '系列头像框不可删除，可停用并保留用户选择' }, { status: 409 })
  if (frame.storageKey && !isDynamicAvatarFrameReference(frame.storageKey)) {
    await deleteFromCos(frame.storageKey).catch((error) => {
      console.error('[avatar-frame.delete] delete asset failed', { frameId, error })
    })
  }
  return NextResponse.json({ ok: true })
}
