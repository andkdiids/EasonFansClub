import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'
import { MAX_PROFILE_POST_GROUP_BATCH, normalizeBatchPostIds } from '@/lib/profile-post-groups'

type RouteContext = { params: Promise<{ groupId: string }> }

/**
 * 批量整理帖子：移入 / 移出 / 跨合集移动。
 * 所有写操作在单个事务内完成，逐帖校验作者与目标合集归属；
 * 一篇帖子只有一个 userPostGroupId，数据库层保证不会同时属于多个合集。
 */
export async function PATCH(request: Request, context: RouteContext) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const { groupId } = await context.params
  const body = await request.json().catch(() => null) as { postIds?: unknown; mode?: unknown } | null
  const postIds = normalizeBatchPostIds(body?.postIds)
  const mode = body?.mode
  if (!postIds) return NextResponse.json({ message: `请提供 1～${MAX_PROFILE_POST_GROUP_BATCH} 个不重复的帖子` }, { status: 400 })
  if (mode !== 'add' && mode !== 'remove') return NextResponse.json({ message: '整理方式无效' }, { status: 400 })

  const result = await prisma.$transaction(async (tx) => {
    // 锁定用户行，串行化该用户的合集整理，避免并发交叉写入。
    await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${guard.user.id} FOR UPDATE`
    const group = await tx.userPostGroup.findFirst({ where: { id: groupId, userId: guard.user.id }, select: { id: true } })
    if (!group) return { kind: 'invalid-group' as const }

    const posts = await tx.post.findMany({
      where: { id: { in: postIds }, isDeleted: false },
      select: { id: true, authorId: true, userPostGroupId: true },
    })
    if (posts.length !== postIds.length) return { kind: 'not-found' as const }
    if (posts.some((post) => post.authorId !== guard.user.id)) return { kind: 'forbidden' as const }

    if (mode === 'remove') {
      // 移出合集：仅影响当前合集的帖子，避免越权清空其他合集。
      const targets = posts.filter((post) => post.userPostGroupId === groupId).map((post) => post.id)
      const updated = targets.length ? await tx.post.updateMany({
        where: { id: { in: targets }, authorId: guard.user.id, isDeleted: false, userPostGroupId: groupId },
        data: { userPostGroupId: null },
      }) : { count: 0 }
      return { kind: 'ok' as const, moved: updated.count, unchanged: posts.length - targets.length, skipped: targets.length - updated.count }
    }

    // 批量移入 / 跨合集移动：全部归入目标合集，覆盖原归属。
    const targets = posts.filter((post) => post.userPostGroupId !== groupId).map((post) => post.id)
    const updated = targets.length ? await tx.post.updateMany({
      where: { id: { in: targets }, authorId: guard.user.id, isDeleted: false },
      data: { userPostGroupId: groupId },
    }) : { count: 0 }
    return { kind: 'ok' as const, moved: updated.count, unchanged: posts.length - targets.length, skipped: targets.length - updated.count }
  })

  if (result.kind === 'invalid-group') return NextResponse.json({ message: '只能使用自己的个人合集' }, { status: 403 })
  if (result.kind === 'not-found') return NextResponse.json({ message: '部分帖子不存在或已经被删除' }, { status: 404 })
  if (result.kind === 'forbidden') return NextResponse.json({ message: '只能整理自己发布的帖子' }, { status: 403 })
  return NextResponse.json({ ok: true, moved: result.moved, unchanged: result.unchanged, skipped: result.skipped }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}
