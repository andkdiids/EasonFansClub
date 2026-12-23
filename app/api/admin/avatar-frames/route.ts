import { isDynamicAvatarFrameReference, verifyAvatarFrameGifReceipt } from '@/lib/avatar-frame-gif-receipt'
import { parseTemplateEffects } from '@/lib/avatar-frame-effects-server'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin, sanitizeText } from '@/lib/security'
import {
  AVATAR_FRAME_LIMITS,
  isAvatarFrameValidityType,
  normalizeAvatarFramePlacement,
  type AvatarFrameValidityType,
} from '@/lib/avatar-frame'
import { getAvatarFrameAdminStats } from '@/lib/avatar-frame-service'
import { avatarFrameAdminSelect, serializeAdminAvatarFrame } from '@/lib/avatar-frame-admin'

export const dynamic = 'force-dynamic'

function parseNumber(value: unknown, min: number, max: number, fallback: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function parseValidity(input: Record<string, unknown>) {
  const type = isAvatarFrameValidityType(input.defaultValidityType) ? input.defaultValidityType : 'PERMANENT' as AvatarFrameValidityType
  const days = Number(input.defaultValidityDays)
  const expiresRaw = typeof input.defaultExpiresAt === 'string' ? input.defaultExpiresAt.trim() : ''
  if (type === 'DAYS') {
    if (!Number.isSafeInteger(days) || days <= 0 || days > 3650) throw new Error('默认有效天数必须是 1-3650 的整数')
    return { type, days, expiresAt: null as Date | null }
  }
  if (type === 'FIXED_DATE') {
    const parsed = expiresRaw ? new Date(expiresRaw) : null
    if (!parsed || !Number.isFinite(parsed.getTime())) throw new Error('请填写默认截止时间')
    return { type, days: null as number | null, expiresAt: parsed }
  }
  return { type, days: null as number | null, expiresAt: null as Date | null }
}

export async function GET(request: Request) {
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const params = new URL(request.url).searchParams
  const query = sanitizeText(params.get('q'), 80)
  const status = sanitizeText(params.get('status'), 20).toUpperCase()

  const frames = await prisma.avatarFrame.findMany({
    where: {
      ...(query ? { OR: [{ name: { contains: query } }, { description: { contains: query } }] } : {}),
      ...(status === 'ACTIVE' || status === 'DISABLED' ? { status } : {}),
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    select: avatarFrameAdminSelect,
  })
  const stats = await getAvatarFrameAdminStats(frames.map((frame) => frame.id))
  return NextResponse.json({ frames: frames.map((frame) => serializeAdminAvatarFrame(frame, stats[frame.id])) }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ message: '参数无效' }, { status: 400 })
  const input = body as Record<string, unknown>

  const name = sanitizeText(input.name, 80)
  if (!name) return NextResponse.json({ message: '请填写头像框名称' }, { status: 400 })
  const imageUrl = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : ''
  const storageKey = typeof input.storageKey === 'string' ? input.storageKey.trim() : ''
  // 只接受后台上传接口返回的存储地址，禁止外部资源地址。
  if (!imageUrl || !/^https?:\/\//.test(imageUrl) || !storageKey.startsWith('avatar-frames/')) {
    return NextResponse.json({ message: '请先通过后台上传透明 PNG 头像框' }, { status: 400 })
  }

  if(isDynamicAvatarFrameReference(storageKey,imageUrl)&&!verifyAvatarFrameGifReceipt(input.motionReceipt,{owner:guard.user.id,key:storageKey,url:imageUrl}))return NextResponse.json({message:'GIF 头像框上传凭证无效，请重新上传'},{status:400})

  let validity
  try {
    validity = parseValidity(input)
  } catch (error) {
    return NextResponse.json({ message: error instanceof Error ? error.message : '有效期配置无效' }, { status: 400 })
  }

  const effects = parseTemplateEffects(input.effects, { owner: guard.user.id })
  if (effects === null) return NextResponse.json({ message: '动态特效配置或粒子素材无效' }, { status: 400 })
  const placement = normalizeAvatarFramePlacement({
    avatarScale: parseNumber(input.avatarScale, AVATAR_FRAME_LIMITS.avatarScale.min, AVATAR_FRAME_LIMITS.avatarScale.max, 1),
    avatarOffsetX: parseNumber(input.avatarOffsetX, AVATAR_FRAME_LIMITS.avatarOffset.min, AVATAR_FRAME_LIMITS.avatarOffset.max, 0),
    avatarOffsetY: parseNumber(input.avatarOffsetY, AVATAR_FRAME_LIMITS.avatarOffset.min, AVATAR_FRAME_LIMITS.avatarOffset.max, 0),
    frameScale: parseNumber(input.frameScale, AVATAR_FRAME_LIMITS.frameScale.min, AVATAR_FRAME_LIMITS.frameScale.max, 1),
  })

  const created = await prisma.avatarFrame.create({
    data: {
      name,
      description: sanitizeText(input.description, 500) || null,
      imageUrl,
      storageKey,
      ...placement,
      ...(effects ? { effects } : {}),
      status: input.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
      sortOrder: Number.isSafeInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : 0,
      defaultValidityType: validity.type,
      defaultValidityDays: validity.days,
      defaultExpiresAt: validity.expiresAt,
    },
    select: avatarFrameAdminSelect,
  })
  return NextResponse.json({ frame: serializeAdminAvatarFrame(created) }, { status: 201 })
}
