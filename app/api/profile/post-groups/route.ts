import { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { privateProfileCollectionWritesEnabled } from '@/lib/profile-collection-private-rollout'
import { rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { isProfilePostGroupVisibility, MAX_PROFILE_POST_GROUPS, normalizeProfilePostGroupDescription, normalizeProfilePostGroupName } from '@/lib/profile-post-groups'

export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const body = await request.json().catch(() => null) as { name?: unknown; description?: unknown; visibility?: unknown } | null
  const name = normalizeProfilePostGroupName(body?.name)
  if (!name) return NextResponse.json({ message: '分组名称需为 1～20 个字符' }, { status: 400 })

  const description = normalizeProfilePostGroupDescription(body?.description ?? null)
  const visibility = body?.visibility === undefined ? 'PUBLIC' : body.visibility
  if (description === undefined || !isProfilePostGroupVisibility(visibility)) {
    return NextResponse.json({ message: '合集简介或可见范围无效' }, { status: 400 })
  }
  // Private writers only open once both readers and the rollback floor enforce visibility.
  if (visibility === 'PRIVATE' && !privateProfileCollectionWritesEnabled()) {
    return NextResponse.json({ message: '私密合集尚未开放' }, { status: 409 })
  }

  try {
    const group = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${guard.user.id} FOR UPDATE`
      const count = await tx.userPostGroup.count({ where: { userId: guard.user.id } })
      if (count >= MAX_PROFILE_POST_GROUPS) return null
      const order = await tx.userPostGroup.aggregate({ where: { userId: guard.user.id }, _max: { sortOrder: true } })
      return tx.userPostGroup.create({
        data: { userId: guard.user.id, name, description, visibility, sortOrder: (order._max.sortOrder ?? -1) + 1 },
        select: { id: true, name: true, sortOrder: true, description: true, visibility: true },
      })
    })
    if (!group) return NextResponse.json({ code: 'PROFILE_POST_GROUP_LIMIT', message: `最多创建${MAX_PROFILE_POST_GROUPS}个分组` }, { status: 409 })
    return NextResponse.json({ group }, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ message: '同名分组已经存在' }, { status: 409 })
    }
    console.error('[profile.post-groups.create]', error)
    return NextResponse.json({ message: '分组暂时无法创建，请稍后重试' }, { status: 503 })
  }
}
