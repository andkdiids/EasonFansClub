import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildPublicPostWhere } from '@/lib/post-moderation'
import { visibleMemoirActivities } from '@/lib/annual-memoir-entry'
import { requireRequestUser, sanitizeText } from '@/lib/security'
import { postNextAdmission, readPostNextBody } from '@/lib/post-next-admission'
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
  const auth = await requireRequestUser(request)
  if (!auth.user) return auth.response
  const parsed = await readPostNextBody(request)
  if ('status' in parsed) return json({ code: parsed.status === 413 ? 'BODY_TOO_LARGE' : 'INVALID_BODY' }, parsed.status)
  const body = parsed.body
  const scope = 'viewer:' + auth.user.id
  if (body.scope !== scope) return json({ code: 'STALE_ACCOUNT_VIEW' }, 409)
  const candidateIds = body.candidates === undefined ? null : normalizeNextPostIds(body.candidates)
  if (body.candidates !== undefined && candidateIds === null) return json({ code: 'INVALID_CANDIDATES' }, 400)
  const source = publicListSource(typeof body.source === 'string' ? body.source : null)
  const { postId } = await params
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(postId)) return json({ code: 'POST_UNAVAILABLE' }, 404)
  if (candidateIds !== null && !source) return json({ code: 'INVALID_SOURCE' }, 400)
  const admission = await postNextAdmission.acquire(auth.user.id, request.signal)
  if ('code' in admission) return NextResponse.json({ code: admission.code, retryAfter: admission.retryAfter }, {
    status: 429, headers: { ...headers, 'Retry-After': String(admission.retryAfter) },
  })
  try {
    const now = new Date()
    const visibility = publicNextWhere(now)
    const current = await prisma.post.findFirst({
      where: { AND: [visibility, { id: postId }] },
      select: { id: true, boardId: true, createdAt: true },
    })
    if (!current) return json({ code: 'POST_UNAVAILABLE' }, 404)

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
    // active board using the existing boardId/createdAt index and a stable id tie-break.
    const next = await prisma.post.findFirst({
      where: { AND: [visibility, { boardId: current.boardId }, { OR: [
        { createdAt: { lt: current.createdAt } },
        { createdAt: current.createdAt, id: { lt: current.id } },
      ] }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })
    return json({ nextId: next?.id ?? null })
  } finally {
    admission.release()
  }
}
