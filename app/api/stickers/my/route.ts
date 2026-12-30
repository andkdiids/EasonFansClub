import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { toPublicMediaUrl } from '@/lib/media-url'

export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const value = Number(new URL(request.url).searchParams.get('page') || '1')
  const page = Number.isSafeInteger(value) && value > 0 ? Math.min(value, 100_000) : 1
  const pageSize = 20
  const rows = await prisma.stickerPack.findMany({
    where: { creatorId: guard.user.id, lifecycle: { not: 'DELETED' } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize + 1,
    select: { id: true, name: true, status: true, rejectionReason: true, reviewedAt: true, createdAt: true, coverUrl: true, type: true, isOfficial: true },
  })
  const uploads = rows.slice(0, pageSize).map(row => ({
    id: row.id, name: row.name, status: row.status, rejectionReason: row.rejectionReason,
    reviewedAt: row.reviewedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
    coverUrl: toPublicMediaUrl(row.coverUrl), type: row.type, isOfficial: row.isOfficial,
  }))
  return NextResponse.json({ success: true, uploads, page, pageSize, hasMore: rows.length > pageSize }, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' } })
}
