import { NextResponse } from 'next/server'
import { getBadgeAcquisitionPage, getBadgeCollection, getBadgeProfileSummary, parseBadgeHistoryCursor } from '@/lib/badge-service'
import { parseUidParam } from '@/lib/uid'
import { prisma } from '@/lib/prisma'
import { getProfileVisibility } from '@/lib/user-privacy'
import { resolveRequestAuth } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ userId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { userId } = await context.params
  const uid = parseUidParam(userId)
  if (uid === null || uid <= 0) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  const target = await prisma.user.findFirst({
    where: { uid, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: { id: true },
  })
  if (!target) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewer = auth.user
  const visibility = await getProfileVisibility(target.id, viewer?.id)
  if (!visibility.isSelf && !visibility.settings.showBadgeHistory) return NextResponse.json({ message: '该用户未公开勋章记录' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  const params = new URL(request.url).searchParams
  if (params.get('view') === 'history') {
    const headers = { 'Cache-Control': 'private, no-store' }
    if (params.get('scope') !== (visibility.isSelf ? 'owner' : 'public')) return NextResponse.json({ message: '账号状态已变化，请刷新' }, { status: 409, headers })
    const cursor = parseBadgeHistoryCursor(params.get('cursor'))
    if (cursor === undefined) return NextResponse.json({ message: '无效的分页位置' }, { status: 400, headers })
    return NextResponse.json(await getBadgeAcquisitionPage(target.id, viewer?.id, cursor), { headers })
  }
  const collection = params.get('preview') === '1'
    ? await getBadgeProfileSummary(target.id, viewer?.id)
    : await getBadgeCollection(target.id, viewer?.id)
  if (!collection) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  return NextResponse.json(collection, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
