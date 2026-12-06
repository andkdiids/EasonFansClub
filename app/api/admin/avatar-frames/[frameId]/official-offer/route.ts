import { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { officialFrameOfferSchema } from '@/lib/official-frame-offer'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ frameId: string }> }
const idPattern = /^[A-Za-z0-9_-]{1,191}$/
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers })

export async function GET(_request: Request, { params }: Context) {
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return reply({ code: 'NOT_FOUND' }, 404)
  const frame = await prisma.avatarFrame.findFirst({
    where: { id: frameId, MarketProduct: null }, select: { id: true, officialOffer: true },
  })
  return frame ? reply({ offer: frame.officialOffer }) : reply({ code: 'NOT_FOUND' }, 404)
}

export async function PATCH(request: Request, { params }: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return reply({ code: 'NOT_FOUND' }, 404)
  const input = await request.json().catch(() => undefined)
  if (input === undefined) return reply({ code: 'INVALID_OFFER' }, 400)
  const parsed = input === null ? null : officialFrameOfferSchema.safeParse(input)
  if (parsed && !parsed.success) return reply({ code: 'INVALID_OFFER' }, 400)
  const data = parsed?.data ?? null
  // Official distribution must never be added to a creator marketplace product.
  const result = await prisma.avatarFrame.updateMany({
    where: { id: frameId, MarketProduct: null },
    data: { officialOffer: data ?? Prisma.DbNull },
  })
  return result.count ? reply({ offer: data }) : reply({ code: 'NOT_FOUND' }, 404)
}
