import { NextResponse } from 'next/server'
import { invalidateCheckInMessagesCache } from '@/lib/checkin-messages'
import { prisma } from '@/lib/prisma'
import { requireUser, sanitizeText } from '@/lib/security'
import { normalizeFriendPair } from '@/lib/friends'
import { lockRelationPair, withRelationRetry } from '@/lib/relation-lock'

type RouteContext = { params: Promise<{ userId: string }> }

export async function POST(request: Request, context: RouteContext) {
  const guard = await requireUser()
  if (!guard.user) return guard.response

  const { userId } = await context.params
  if (guard.user.id === userId) {
    return NextResponse.json({ message: '不能拉黑自己' }, { status: 400 })
  }

  const body = await request.json().catch(() => null)
  await withRelationRetry(() => prisma.$transaction(async (tx) => {
    await lockRelationPair(tx, guard.user.id, userId)
  await tx.block.upsert({
    where: {
      blockerId_blockedId: {
        blockerId: guard.user.id,
        blockedId: userId,
      },
    },
    update: { reason: sanitizeText(body?.reason, 120) || null },
    create: {
      blockerId: guard.user.id,
      blockedId: userId,
      reason: sanitizeText(body?.reason, 120) || null,
    },
  })

  await tx.follow.deleteMany({
    where: {
      OR: [
        { followerId: guard.user.id, followingId: userId },
        { followerId: userId, followingId: guard.user.id },
      ],
    },
  })
  await tx.friendFollow.deleteMany({
    where: {
      OR: [
        { followerId: guard.user.id, followedId: userId },
        { followerId: userId, followedId: guard.user.id },
      ],
    },
  })
  // FRIEND_RELATION_V3：拉黑优先级高于好友关系，互关好友资格立即失效。
  const [userAId, userBId] = normalizeFriendPair(guard.user.id, userId)
  await tx.friendship.deleteMany({ where: { userAId, userBId } })
  }))
  invalidateCheckInMessagesCache()

  return NextResponse.json({ blocked: true })
}

export async function DELETE(_request: Request, context: RouteContext) {
  const guard = await requireUser()
  if (!guard.user) return guard.response

  const { userId } = await context.params
  await withRelationRetry(() => prisma.$transaction(async (tx) => {
    await lockRelationPair(tx, guard.user.id, userId)
    await tx.block.deleteMany({ where: { blockerId: guard.user.id, blockedId: userId } })
  }))

  return NextResponse.json({ blocked: false })
}
