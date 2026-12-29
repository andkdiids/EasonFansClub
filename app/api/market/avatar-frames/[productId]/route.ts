import { NextResponse } from 'next/server'
import { getPublicFrameProducts } from '@/lib/frame-market-catalog'
import { prisma } from '@/lib/prisma'
import { requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'
const options = {headers: {'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization'}}

export async function GET(request: Request, {params}: {params: Promise<{productId: string}>}) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const {productId} = await params
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(productId)) return NextResponse.json({message: '商品不存在'}, {...options, status: 404})
  const [products, viewer] = await Promise.all([
    getPublicFrameProducts([productId], guard.user.id),
    prisma.user.findUnique({where: {id: guard.user.id}, select: {points: true}}),
  ])
  if (!products[0] || !viewer) return NextResponse.json({message: '商品暂不可兑换'}, {...options, status: 404})
  return NextResponse.json({product: products[0], balance: viewer.points}, options)
}
