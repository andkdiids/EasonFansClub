import { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { privateProfileCollectionWritesEnabled } from '@/lib/profile-collection-private-rollout'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'
import { isProfilePostGroupDirection, isProfilePostGroupVisibility, normalizeProfilePostGroupDescription, normalizeProfilePostGroupName } from '@/lib/profile-post-groups'

type RouteContext = { params: Promise<{ groupId: string }> }

async function updateGroup(request: Request, context: RouteContext) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const { groupId } = await context.params
  const body = await request.json().catch(() => null) as { name?: unknown; direction?: unknown; coverPostId?: unknown; description?: unknown; visibility?: unknown } | null
  const hasName = Boolean(body && Object.prototype.hasOwnProperty.call(body, 'name'))
  const name = hasName ? normalizeProfilePostGroupName(body?.name) : null
  if (hasName && !name) return NextResponse.json({ message: '分组名称需为 1～20 个字符' }, { status: 400 })
  const direction = body?.direction
  if (direction !== undefined && !isProfilePostGroupDirection(direction)) {
    return NextResponse.json({ message: '分组排序方向无效' }, { status: 400 })
  }
  const hasCover = Boolean(body && Object.prototype.hasOwnProperty.call(body, 'coverPostId'))
  const coverPostId = hasCover ? body?.coverPostId : undefined
  if (hasCover && coverPostId !== null && (typeof coverPostId !== 'string' || !coverPostId.trim())) {
    return NextResponse.json({ message: '封面帖子参数无效' }, { status: 400 })
  }
  const description = body?.description === undefined ? undefined : normalizeProfilePostGroupDescription(body.description)
  const visibility = body?.visibility === undefined ? undefined : body.visibility
  if ((body?.description !== undefined && description === undefined) || (visibility !== undefined && !isProfilePostGroupVisibility(visibility))) {
    return NextResponse.json({ message: '合集简介或可见范围无效' }, { status: 400 })
  }
  const nextVisibility = isProfilePostGroupVisibility(visibility) ? visibility : undefined
  if (!hasName && direction === undefined && !hasCover && description === undefined && !nextVisibility) return NextResponse.json({ message: '没有可更新的字段' }, { status: 400 })

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${guard.user.id} FOR UPDATE`
      const groups = await tx.userPostGroup.findMany({
        where: { userId: guard.user.id },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, sortOrder: true, visibility: true },
      })
      const index = groups.findIndex((group) => group.id === groupId)
      if (index < 0) return { kind: 'not-found' as const }
      if (nextVisibility === 'PRIVATE' && groups[index].visibility !== 'PRIVATE' && !privateProfileCollectionWritesEnabled()) {
        return { kind: 'private-unavailable' as const }
      }

      const nextCover = typeof coverPostId === 'string' ? coverPostId.trim() : null
      if (hasCover && nextCover) {
        const coverPost = await tx.post.findFirst({
          where: { id: nextCover, authorId: guard.user.id, isDeleted: false, userPostGroupId: groupId },
          select: { id: true },
        })
        // Validate all requested changes before any write; early return commits.
        if (!coverPost) return { kind: 'invalid-cover' as const }
      }
      if (direction) {
        const nextIndex = direction === 'up' ? index - 1 : index + 1
        if (nextIndex >= 0 && nextIndex < groups.length) {
          ;[groups[index], groups[nextIndex]] = [groups[nextIndex], groups[index]]
          // Normalize old duplicate ranks while applying the actual order.
          for (const [sortOrder, group] of groups.entries()) {
            if (group.sortOrder !== sortOrder) await tx.userPostGroup.update({ where: { id: group.id }, data: { sortOrder } })
          }
        }
      }
      if (hasCover || name || description !== undefined || nextVisibility) await tx.userPostGroup.update({ where: { id: groupId }, data: {
        ...(name ? { name } : {}), ...(hasCover ? { coverPostId: nextCover } : {}),
        ...(description !== undefined ? { description } : {}), ...(nextVisibility ? { visibility: nextVisibility } : {}),
      } })
      return { kind: 'ok' as const }
    })
    if (result.kind === 'not-found') return NextResponse.json({ message: '分组不存在' }, { status: 404 })
    if (result.kind === 'private-unavailable') return NextResponse.json({ message: '私密合集尚未开放' }, { status: 409 })
    if (result.kind === 'invalid-cover') return NextResponse.json({ message: '封面必须是该合集内自己发布的帖子' }, { status: 403 })
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ message: '同名分组已经存在' }, { status: 409 })
    }
    console.error('[profile.post-groups.update]', error)
    return NextResponse.json({ message: '分组暂时无法更新，请稍后重试' }, { status: 503 })
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  return updateGroup(request, context)
}

export async function DELETE(request: Request, context: RouteContext) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const { groupId } = await context.params
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${guard.user.id} FOR UPDATE`
      return tx.userPostGroup.deleteMany({ where: { id: groupId, userId: guard.user.id } })
    })
    if (!result.count) return NextResponse.json({ message: '分组不存在' }, { status: 404 })
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  } catch (error) {
    console.error('[profile.post-groups.delete]', error)
    return NextResponse.json({ message: '分组暂时无法删除，请稍后重试' }, { status: 503 })
  }
}
