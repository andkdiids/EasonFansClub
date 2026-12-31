import { randomUUID } from 'node:crypto'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import {
  createPostViewKey,
  parsePostViewHistory,
  POST_VIEW_HISTORY_COOKIE,
  POST_VIEW_WINDOW_MS,
  POST_VIEWER_COOKIE,
  recordPostView,
  serializePostViewHistory,
  shouldCountPostView,
} from '@/lib/post-views'
import { prisma } from '@/lib/prisma'
import { recordAccountPostBrowse } from '@/lib/post-browse-history'
import { verifyPostBrowsePermit } from '@/lib/post-browse-permit'
import { buildPublicPostWhere as publicPostWhere } from '@/lib/post-moderation'
import { rejectInvalidRequestOrigin } from '@/lib/security'

export const dynamic = 'force-dynamic'

const recentRequests = new Map<string, number>()

export async function POST(request: Request, context: { params: Promise<{ postId: string }> }) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin

  const { postId } = await context.params
  const user = await getCurrentUser()
  const cookieStore = await cookies()
  let anonymousId = cookieStore.get(POST_VIEWER_COOKIE)?.value
  if (!user && !anonymousId) anonymousId = randomUUID()
  const identity = user ? `user:${user.id}` : `anonymous:${anonymousId}`
  const key = createPostViewKey(postId, identity)
  const now = Date.now()
  const incomingHistory = cookieStore.get(POST_VIEW_HISTORY_COOKIE)?.value
  const history = parsePostViewHistory(incomingHistory, now)
  if (recentRequests.size > 1000) {
    recentRequests.forEach((timestamp, requestKey) => {
      if (timestamp <= now - POST_VIEW_WINDOW_MS) recentRequests.delete(requestKey)
    })
  }
  const recentlyRequested = (recentRequests.get(key) || 0) > now - POST_VIEW_WINDOW_MS
  const shouldIncrement = !recentlyRequested && shouldCountPostView(history, key, now)

  const visiblePostWhere = {
    ...publicPostWhere(),
    id: postId,
    User: { status: 'ACTIVE' as const, isDeleted: false, Profile: { isNot: null } },
  }
  if (shouldIncrement) recentRequests.set(key, now)
  const updated = shouldIncrement
    ? await prisma.post.updateMany({ where: visiblePostWhere, data: { viewCount: { increment: 1 } } })
    : null
  const post = !shouldIncrement || updated?.count
    ? await prisma.post.findFirst({ where: visiblePostWhere, select: { viewCount: true } })
    : null
  if (!post) {
    if (shouldIncrement) recentRequests.delete(key)
    return NextResponse.json({ message: '帖子不存在或不可用' }, { status: 404 })
  }

  if (user && verifyPostBrowsePermit(request.headers.get('x-ecfc-browse-permit'), user.id, postId, now)) {
    await recordAccountPostBrowse(prisma, user.id, postId, key, now)
  }

  const response = NextResponse.json({ viewCount: post.viewCount, counted: shouldIncrement }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  const encodedHistory = serializePostViewHistory(recordPostView(history, key, now))
  // Upgrade a legacy cookie once; do not send an identical cookie again on a duplicate view.
  if (encodedHistory !== incomingHistory) response.cookies.set(POST_VIEW_HISTORY_COOKIE, encodedHistory, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24,
  })
  if (!user && anonymousId && !cookieStore.get(POST_VIEWER_COOKIE)) {
    response.cookies.set(POST_VIEWER_COOKIE, anonymousId, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365,
    })
  }
  return response
}
