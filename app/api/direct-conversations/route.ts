import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { directConversationReadMenuEnabled } from '@/lib/direct-conversation-read'
import { compareActionableConversationOrder } from '@/lib/friend-conversation-order'
import { getFriendDisplayName, getPublicUserDisplayName, loadFriendRemarkMap } from '@/lib/friend-remarks'
import { ensureFriendConversation } from '@/lib/friends'
import { getConversationRelation, getConnectionCounts } from '@/lib/relation'
import { calculateGrowthSummary, defaultGrowthLevels, listGrowthLevels } from '@/lib/growth'
import { getEquippedBadgesForUsers, getFirstEquippedBadgeForUsers } from '@/lib/badge-service'
import { publicImageUrl } from '@/lib/images'
import { prisma } from '@/lib/prisma'
import { actionableDirectMessagesByConversation, directMessageSequenceOrder, directMessageVisibleAfterClear, inspectDirectMessageUnreadCounts } from '@/lib/direct-message-unread-policy'
import { publicModerationText } from '@/lib/content-moderation'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'
import { parsePostShareSnapshot, postSharePreview } from '@/lib/post-share-types'
import { materialSharePreview, parseMaterialShareSnapshot } from '@/lib/material-share-types'

const pageSize = 30
const maxOffset = 30_000
const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' }

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/direct-conversations',
    ip: { limit: 240, windowSeconds: 60 },
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited
  const params = new URL(request.url).searchParams
  if (params.get('inspect') === 'unread-counts') {
    // Same self-auth, rate limit and private cache policy as the inbox.
    return NextResponse.json({ directMessages: await inspectDirectMessageUnreadCounts(prisma, user.id, true) }, { headers: privateHeaders })
  }
  const rawOffset = params.get('offset')
  const orderVersion = params.get('orderVersion')
  if ((rawOffset !== null && (!/^\d{1,5}$/.test(rawOffset) || Number(rawOffset) > maxOffset || Number(rawOffset) % pageSize !== 0)) ||
      (orderVersion !== null && !/^[A-Za-z0-9_-]{43}$/.test(orderVersion)) || (Number(rawOffset) > 0 && orderVersion === null)) {
    return NextResponse.json({ code: 'INVALID_INBOX_PAGE' }, { status: 400, headers: privateHeaders })
  }
  const offset = rawOffset === null ? 0 : Number(rawOffset)
  const [candidates, unreadByConversation, friendTotal, growthLevels] = await Promise.all([
    prisma.conversation.findMany({
      where: { AND: [
        { ConversationParticipant: { some: { userId: user.id, isDeleted: false } } },
        { ConversationParticipant: { some: { userId: { not: user.id }, isDeleted: false } } },
      ] },
      select: { id: true, createdAt: true,
        ConversationParticipant: { where: { userId: user.id }, select: { clearedAt: true, clearedSequence: true, pinnedAt: true } },
        DirectMessage: { orderBy: directMessageSequenceOrder, take: 1, select: { createdAt: true, sequence: true } },
      },
    }),
    actionableDirectMessagesByConversation(prisma, user.id, undefined, true),
    getConnectionCounts(user.id).then(counts => counts.mutual),
    listGrowthLevels().catch(() => [...defaultGrowthLevels]),
  ])
  const ranked = candidates.flatMap(row => {
    const mine = row.ConversationParticipant[0]
    const latest = row.DirectMessage[0]
    if (!mine || !latest || !directMessageVisibleAfterClear(latest, mine)) return []
    return [{ stableId: row.id, latestMessageAt: latest.createdAt, fallbackAt: row.createdAt,
      isPinned: Boolean(mine.pinnedAt), unreadCount: unreadByConversation.get(row.id) ?? 0 }]
  }).sort(compareActionableConversationOrder)
  // The token is bound to this viewer and the actual ID order, not message
  // bodies/timestamps. A mutable unread rank cannot safely reuse a stale offset.
  const currentOrder = createHash('sha256').update(JSON.stringify([user.id, ranked.map(row => row.stableId)])).digest('base64url')
  if (offset > 0 && currentOrder !== orderVersion) {
    return NextResponse.json({ code: 'INBOX_ORDER_CHANGED' }, { status: 409, headers: privateHeaders })
  }
  const page = ranked.slice(offset, offset + pageSize)
  const next = offset + page.length
  const nextOffset = next <= maxOffset && next < ranked.length ? next : null
  const visibleIds = page.map(row => row.stableId)
  // Hydrate body/peer previews only after ranking and limiting. Recheck membership
  // in case a peer or the viewer cleared/access changed after collecting candidates.
  const details = visibleIds.length ? await prisma.conversation.findMany({
    where: { id: { in: visibleIds }, AND: [
      { ConversationParticipant: { some: { userId: user.id, isDeleted: false } } },
      { ConversationParticipant: { some: { userId: { not: user.id }, isDeleted: false } } },
    ] },
      include: {
        ConversationParticipant: { select: { userId: true, lastReadAt: true, clearedAt: true, clearedSequence: true, pinnedAt: true, isMuted: true, isDeleted: true, User: { select: { id: true, uid: true, nickname: true, usernameModerationStatus: true, nicknameModerationStatus: true, nicknameViolationDisplay: true, bio: true, bioModerationStatus: true, experience: true, isOnline: true, lastActiveAt: true, createdAt: true, avatarUrl: true, Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true, bio: true, bioModerationStatus: true } } } } } },
        DirectMessage: { orderBy: directMessageSequenceOrder, take: 1, select: { id: true, content: true, moderationStatus: true, createdAt: true, sequence: true, senderId: true, type: true, imageUrl: true, stickerId: true, metadata: true, isDeleted: true } },
      },
  }) : []
  const byId = new Map(details.map(row => [row.id, row]))
  const conversations = visibleIds.flatMap(id => {
    const row = byId.get(id), mine = row?.ConversationParticipant.find(item => item.userId === user.id)
    const latest = row?.DirectMessage[0]
    return row && mine && latest && directMessageVisibleAfterClear(latest, mine) ? [row] : []
  })
  const otherUserIds = conversations.flatMap((row) => row.ConversationParticipant
    .filter((participant) => participant.userId !== user.id)
    .map((participant) => participant.userId))
  const [remarkMap, equippedBadges] = await Promise.all([
    loadFriendRemarkMap(user.id, otherUserIds),
    params.get('badgeDisplay') === 'summary'
      ? getFirstEquippedBadgeForUsers(otherUserIds)
      : getEquippedBadgesForUsers(otherUserIds),
  ])
  return NextResponse.json({ conversations: conversations.map((row) => {
    const other = row.ConversationParticipant.find((participant) => participant.userId !== user.id && !participant.isDeleted)
    const growth = other?.User ? calculateGrowthSummary(other.User.experience, growthLevels) : null
    const publicProfile = other?.User?.Profile
      ? {
          displayName: publicModerationText(other.User.Profile.displayName, other.User.Profile.displayNameModerationStatus),
          avatarUrl: publicImageUrl(other.User.Profile.avatarUrl),
          bio: publicModerationText(other.User.Profile.bio, other.User.Profile.bioModerationStatus),
        }
      : null
    const otherUser = other?.User
      ? {
          id: other.User.id,
          uid: other.User.uid,
          nickname: getPublicUserDisplayName(other.User),
          friendRemark: other.User.id ? (remarkMap.get(other.User.id) || null) : null,
          displayName: getFriendDisplayName({
            nickname: getPublicUserDisplayName(other.User),
            friendRemark: other.User.id ? remarkMap.get(other.User.id) : null,
            isFriendContext: Boolean(other.User.id && remarkMap.has(other.User.id)),
          }),
          avatarUrl: publicImageUrl(other.User.avatarUrl),
          bio: publicModerationText(other.User.Profile?.bio || other.User.bio, other.User.Profile?.bioModerationStatus || other.User.bioModerationStatus),
          isOnline: other.User.isOnline,
          lastActiveAt: other.User.lastActiveAt,
          createdAt: other.User.createdAt,
          level: growth?.level || 0,
          levelName: growth?.levelName || '',
           equippedBadges: equippedBadges.get(other.User.id) || [],
           equippedBadge: equippedBadges.get(other.User.id)?.[0] || null,
          profile: publicProfile,
          // Keep the legacy public key for older clients while the new
          // FriendDock consumes the lower-case normalized shape above.
          Profile: publicProfile,
        }
      : null
    const latestMessage = row.DirectMessage[0]
      ? {
          id: row.DirectMessage[0].id,
          content: row.DirectMessage[0].isDeleted ? '' : publicModerationText(row.DirectMessage[0].content, row.DirectMessage[0].moderationStatus),
          createdAt: row.DirectMessage[0].createdAt,
          senderId: row.DirectMessage[0].senderId,
          type: row.DirectMessage[0].type,
          recalled: row.DirectMessage[0].isDeleted,
          preview: getConversationMessagePreview(row.DirectMessage[0]),
        }
      : null
    return {
      id: row.id,
      lastMessageAt: latestMessage?.createdAt || null,
      pinnedAt: row.ConversationParticipant.find((participant) => participant.userId === user.id)?.pinnedAt || null,
      isMuted: row.ConversationParticipant.find((participant) => participant.userId === user.id)?.isMuted === true,
      otherUser,
      latestMessage,
      unreadCount: unreadByConversation.get(row.id) || 0,
    }
    }), friendTotal, nextOffset, orderVersion: currentOrder,
    markConversationReadEnabled: directConversationReadMenuEnabled(),
  }, { headers: privateHeaders })
}

function getConversationMessagePreview(message: {
  content: string
  moderationStatus: string | null
  type: string
  imageUrl: string | null
  stickerId: string | null
  isDeleted: boolean
  metadata?: unknown
}) {
  if (message.isDeleted) return '消息已撤回'
  if (message.type === 'IMAGE' || message.imageUrl) return '[图片]'
  if (message.type === 'STICKER' || message.stickerId) return '[表情]'
  if (message.type === 'POST_SHARE') {
    const snapshot = parsePostShareSnapshot(message.metadata)
    return snapshot ? postSharePreview(snapshot) : '[帖子] 分享了一个帖子'
  }
  if (message.type === 'MATERIAL_SHARE') {
    const snapshot = parseMaterialShareSnapshot(message.metadata)
    return snapshot ? materialSharePreview(snapshot) : '[物料] 分享了一份物料'
  }
  const text = publicModerationText(message.content, message.moderationStatus).replace(/\s+/g, ' ').trim()
  return text || '[消息]'
}

export async function POST(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/direct-conversations',
    ip: { limit: 60, windowSeconds: 60 },
    user: { limit: 30, windowSeconds: 60 },
  }, '私信会话创建过于频繁，请稍后再试')
  if (limited) return limited
  const body = await request.json().catch(() => null)
  const targetUid = Number(body?.targetUid)
  const target = await prisma.user.findFirst({ where: { uid: targetUid, status: 'ACTIVE', isDeleted: false }, select: { id: true } })
  if (!target || target.id === user.id) return NextResponse.json({ message: '用户不存在' }, { status: 404, headers: privateHeaders })
  // FRIEND_RELATION_V3: conversation creation follows the unified relation
  // layer. Mutual friends may chat freely. A one-way follower may open the
  // conversation so that the single proactive-message quota can be consumed.
  // The messages route still owns the actual send permission, so opening a
  // conversation never grants more than one proactive message.
  const relation = await getConversationRelation(user.id, target.id)
  if (relation.isBlocked) {
    return NextResponse.json({ code: 'BLOCKED', message: '关系限制，无法发送消息' }, { status: 403, headers: privateHeaders })
  }
  if (!relation.isMutual && !relation.isFollowing && !relation.isFollowedBy) {
    return NextResponse.json({ code: 'NOT_FRIEND', message: '请先关注对方，或向关注你的用户发送消息' }, { status: 403, headers: privateHeaders })
  }
  const conversation = await prisma.$transaction((tx) => ensureFriendConversation(tx, user.id, target.id), { timeout: 15_000, maxWait: 5_000 })
  return NextResponse.json({ conversation }, { headers: privateHeaders })
}
