import { revalidatePath } from 'next/cache'
import { NextResponse } from 'next/server'
import { isEmptyBadgeGifAttachBody } from '@/lib/badge-gif-attach-body'
import { attachReadyBadgeGif } from '@/lib/badge-gif-attach'
import { toPublicMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }
const missing = () => new Response(null, { status: 404, headers: noStore })
const badgeIdPattern = /^[a-zA-Z0-9_-]{1,191}$/
const assetIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
type Context = { params: Promise<{ badgeId: string }> }

export async function GET(request: Request, { params }: Context) {
  if (process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED !== '1') return missing()
  const guard = await requireAdmin('achievement_manage', request)
  if (!guard.user) return guard.response
  const { badgeId } = await params
  if (!badgeIdPattern.test(badgeId) || new URL(request.url).search) return missing()
  const badge = await prisma.badge.findUnique({ where: { id: badgeId }, select: { updatedAt: true, motionAssetId: true, iconUrl: true } })
  return badge ? NextResponse.json({ revision: badge.updatedAt, assetId: badge.motionAssetId,
    iconUrl: toPublicMediaUrl(badge.iconUrl) }, { headers: noStore }) : missing()
}

export async function POST(request: Request, { params }: Context) {
  if (process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED !== '1') return missing()
  const invalid = rejectInvalidRequestOrigin(request)
  if (invalid) return invalid
  const guard = await requireAdmin('achievement_manage', request)
  if (!guard.user) return guard.response
  const { badgeId } = await params
  const query = new URL(request.url).searchParams
  const assetId = query.get('assetId')
  const revision = query.get('revision')
  const expectedRevision = revision ? new Date(revision) : null
  if (!badgeIdPattern.test(badgeId) || !assetId || !assetIdPattern.test(assetId) || !expectedRevision ||
      !Number.isFinite(expectedRevision.getTime()) || expectedRevision.toISOString() !== revision || [...query].length !== 2 || !(await isEmptyBadgeGifAttachBody(request))) {
    return NextResponse.json({ code: 'BADGE_GIF_ATTACH_INVALID' }, { status: 400, headers: noStore })
  }
  const result = await attachReadyBadgeGif({ badgeId, assetId, actorId: guard.user.id, expectedRevision })
  if (result.code !== 'ATTACHED') return NextResponse.json(result, { status: result.code === 'BADGE_GIF_BADGE_NOT_FOUND' ? 404 : 409, headers: noStore })
  revalidatePath('/badges')
  revalidatePath('/admin/badges')
  return NextResponse.json(result, { headers: noStore })
}
