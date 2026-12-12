import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { POST_PUBLICATION_ADMIN_PATH } from '@/lib/post-publication-operations'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }
const postIdPattern = /^[a-zA-Z0-9_-]{1,100}$/

export async function POST(request: Request) {
  const badOrigin = rejectInvalidRequestOrigin(request)
  if (badOrigin) return badOrigin
  const guard = await requireAdmin('post_manage', request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: 'admin:scheduled-post-publication-retry', user: { limit: 15, windowSeconds: 60 }, ip: { limit: 30, windowSeconds: 60 },
  })
  if (limited) return limited
  const form = await request.formData().catch(() => null)
  const postId = form?.get('postId')
  if (typeof postId !== 'string' || !postIdPattern.test(postId)) return NextResponse.json({ code: 'INVALID_POST_ID' }, { status: 400, headers })
  const now = new Date()
  // Make the existing worker eligible to claim the failed task. Never reset attempts or write rewards here.
  const updated = await prisma.postPublicationEvent.updateMany({
    where: { postId, status: 'FAILED', availableAt: { gt: now }, lockedAt: null, lockToken: null,
      Post: { scheduledPublishAt: { not: null }, isDeleted: false, status: 'PUBLISHED',
        publicationStatus: 'PUBLISHED', moderationStatus: 'APPROVED' } },
    data: { availableAt: now },
  })
  return NextResponse.redirect(new URL(POST_PUBLICATION_ADMIN_PATH + '?queued=' + (updated.count === 1 ? '1' : '0') + '&postId=' + encodeURIComponent(postId), request.url), { status: 303, headers })
}
