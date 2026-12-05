import { NextResponse } from 'next/server'
import { addFeedCommentPreviews } from '@/lib/anywhere-door/feed-preview'

import { canAccessAnywhereDoor } from '@/lib/anywhere-door/access'
import { getPublicSocialPostFeed, decodeSocialCursor } from '@/lib/social-posts'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  if (!(await canAccessAnywhereDoor(user))) return NextResponse.json({ ok: false, code: 'FEATURE_DISABLED', message: '随意门当前未开放' }, { status: 404 })
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/anywhere-door:GET',
    ip: { limit: 120, windowSeconds: 60 },
    user: { limit: 60, windowSeconds: 60 },
  })
  if (limited) return limited

  const url = new URL(request.url)
  const cursor = url.searchParams.get('cursor')
  if (cursor && !decodeSocialCursor(cursor)) return NextResponse.json({ ok: false, message: '分页游标无效' }, { status: 400 })
  const limit = Number(url.searchParams.get('limit') || 20)
  try {
    const feed = await getPublicSocialPostFeed({ cursor, limit, viewerId: user.id })
    const response = url.searchParams.get('commentsPreview') === '1'
      ? { ...feed, items: await addFeedCommentPreviews(feed.items, user.id) } : feed
    return NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } })
  } catch (error) {
    console.error('[anywhere-door.feed]', { errorName: error instanceof Error ? error.name : 'unknown' })
    return NextResponse.json({ ok: false, message: '随意门内容暂时无法加载' }, { status: 503 })
  }
}
