import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildPublicPostWhere } from '@/lib/post-moderation'
import { visibleMemoirActivities } from '@/lib/annual-memoir-entry'
import { resolveRequestAuth, sanitizeText } from '@/lib/security'
import { getMutualFriendIds } from '@/lib/relation'
import { firstVisibleNextId, forumNextMode, normalizeNextPostIds, publicListSource } from '@/lib/post-next'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers })

/** The same public eligibility checks as the discovery feed, including live
 * expiry, active board/author and unreleased annual activities. */
function publicNextWhere(now: Date): Prisma.PostWhereInput {
  return {
    AND: [
      buildPublicPostWhere(now),
      { User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } }, Board: { isActive: true } },
      { OR: [{ TopicActivity: { is: null } }, { TopicActivity: { is: visibleMemoirActivities(now) } }] },
      { OR: [{ WebVideoSubmission: { is: null } }, { WebVideoSubmission: { is: { state: { notIn: ['PROCESSING', 'FAILED'] } } } }] },
    ],
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ postId: string }> }) {
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const body = await request.json().catch(() => null)
  const scope = auth.user ? 'viewer:' + auth.user.id : 'guest'
  if (!body || typeof body !== 'object' || body.scope !== scope) return json({ code: 'STALE_ACCOUNT_VIEW' }, 409)
  const candidateIds = body.candidates === undefined ? null : normalizeNextPostIds(body.candidates)
  if (body.candidates !== undefined && candidateIds === null) return json({ code: 'INVALID_CANDIDATES' }, 400)
  const source = publicListSource(body.source)
  const { postId } = await params
  const now = new Date()
  const visibility = publicNextWhere(now)
  const current = await prisma.post.findFirst({
    where: { AND: [visibility, { id: postId }] },
    select: { id: true, boardId: true, publishedAt: true },
  })
  if (!current?.publishedAt) return json({ code: 'POST_UNAVAILABLE' }, 404)

  if (candidateIds !== null) {
    if (!source) return json({ code: 'INVALID_SOURCE' }, 400)
    const ids = candidateIds.filter(id => id !== postId)
    if (!ids.length) return json({ nextId: null })
    const filters: Prisma.PostWhereInput[] = []
    if (source.pathname === '/forum') {
      const board = sanitizeText(source.searchParams.get('board') || '', 80)
      const query = sanitizeText(source.searchParams.get('query') || '', 100)
      const mode = forumNextMode(source, body.legacyFish === true)
      if (board && board !== 'all') filters.push({ Board: { OR: [{ slug: board }, { id: board }] } })
      if (!board && !query && (mode === 'hot' || mode === 'latest')) filters.push({ Board: { slug: { not: 'announcements' } } })
      if (query) filters.push({ OR: [{ title: { contains: query } }, { summary: { contains: query } }] })
      if (mode === 'friends') {
        if (!auth.user) return json({ code: 'STALE_ACCOUNT_VIEW' }, 409)
        const friends = await getMutualFriendIds(auth.user.id)
        if (!friends.length) return json({ nextId: null })
        filters.push({ authorId: { in: friends } })
      }
    }
    const rows = await prisma.post.findMany({
      where: { AND: [visibility, { id: { in: ids } }, ...filters] },
      select: { id: true },
    })
    return json({ nextId: firstVisibleNextId(ids, rows.map(row => row.id)) })
  }

  // Direct/shared links have no verified list context. Traverse the same
  // active board in a deterministic descending publication-time/id order.
  const next = await prisma.post.findFirst({
    where: { AND: [visibility, { boardId: current.boardId }, { OR: [
      { publishedAt: { lt: current.publishedAt } },
      { publishedAt: current.publishedAt, id: { lt: current.id } },
    ] }] },
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  })
  return json({ nextId: next?.id ?? null })
}
