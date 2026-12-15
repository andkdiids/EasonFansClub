import { normalizeAvatarFrameEffects } from '@/lib/avatar-frame-effects'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { publicImageUrl } from '@/lib/images'

export const dynamic = 'force-dynamic'

const idPattern = /^[A-Za-z0-9_-]{1,191}$/

/**
 * 头像框公开展示信息（名称 + 图片 + 定位参数）。
 * 用于预览与分享场景；不包含任何用户发放记录或有效期数据。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const { frameId } = await params
  if (!idPattern.test(frameId)) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })
  const frame = await prisma.avatarFrame.findFirst({
    where: { id: frameId, status: 'ACTIVE' },
    select: { id: true, name: true, description: true, imageUrl: true, avatarScale: true, avatarOffsetX: true, avatarOffsetY: true, frameScale: true, effects: true },
  })
  if (!frame) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })
  return NextResponse.json({
    frame: {
      frameId: frame.id,
      name: frame.name,
      description: frame.description,
      imageUrl: publicImageUrl(frame.imageUrl) || frame.imageUrl,
      avatarScale: frame.avatarScale,
      avatarOffsetX: frame.avatarOffsetX,
      avatarOffsetY: frame.avatarOffsetY,
      frameScale: frame.frameScale, effects: normalizeAvatarFrameEffects(frame.effects),
    },
  }, { headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=600' } })
}
