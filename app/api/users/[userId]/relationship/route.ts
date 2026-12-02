import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRequestUser } from '@/lib/security'
import { getConnectionCounts, getConversationRelation } from '@/lib/relation'

type RouteContext = { params: Promise<{ userId: string }> }

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Cookie, Authorization',
}

export async function GET(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const { userId } = await context.params
  const target = await prisma.user.findFirst({
    where: { id: userId, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: { id: true },
  })
  if (!target) return NextResponse.json({ message: '用户不存在或不可见' }, { status: 404, headers: privateHeaders })

  const relation = guard.user.id === target.id
    ? null
    : await getConversationRelation(guard.user.id, target.id)
  const counts = await getConnectionCounts(target.id)
  // FRIEND_RELATION_V3: every counter in this payload comes from the unified
  // relation layer (FriendFollow is authoritative). The legacy Follow
  // projection table is empty in production, so reading it here would ship two
  // contradictory count sets for the same user.
  const followers = counts.followers
  const following = counts.following

  const isBlocked = relation?.isBlocked ?? false
  const follows = relation?.isFollowing ?? false
  const followedBy = relation?.isFollowedBy ?? false
  const state = guard.user.id === target.id
    ? 'SELF'
    : isBlocked ? 'BLOCKED'
      : follows && followedBy ? 'MUTUAL'
        : follows ? 'FOLLOWING'
          : followedBy ? 'FOLLOWED_BY' : 'NONE'

  return NextResponse.json({
    relationship: {
      state,
      viewerFollowsTarget: follows,
      targetFollowsViewer: followedBy,
      blocked: isBlocked,
      canMessage: relation?.canSendNormalMessage ?? false,
      // FRIEND_RELATION_V3 explicit fields; clients must not guess friendship.
      mutual: relation?.isMutual ?? false,
      friendshipStatus: guard.user.id === target.id ? 'SELF' : state,
      canSendFirstMessage: relation?.canSendFirstMessage ?? false,
      firstMessageUsed: relation?.firstMessageUsed ?? false,
    },
    counts: {
      // Legacy fields stay for older App builds, but they now carry the same
      // unified numbers as the authoritative fields below.
      followers,
      following,
      // FRIEND_RELATION_V3 authoritative counters: FriendFollow relations.
      friendFollowers: counts.followers,
      friendFollowing: counts.following,
      mutual: counts.mutual,
    },
  }, { headers: privateHeaders })
}
