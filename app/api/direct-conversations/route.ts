import { NextResponse } from 'next/server'
import { compareFriendConversationOrder } from '@/lib/friend-conversation-order'
import { getFriendDisplayName, getPublicUserDisplayName, loadFriendRemarkMap } from '@/lib/friend-remarks'
import { ensureFriendConversation } from '@/lib/friends'
import { getConversationRelation, getConnectionCounts } from '@/lib/relation'
import { calculateGrowthSummary, defaultGrowthLevels, listGrowthLevels } from '@/lib/growth'
import { getEquippedBadgesForUsers } from '@/lib/badge-service'
import { publicImageUrl } from '@/lib/images'
import { prisma } from '@/lib/prisma'
import { countableDirectMessageWhere } from '@/lib/direct-message-unread-policy'
import { publicModerationText } from '@/lib/content-moderation'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'
import { parsePostShareSnapshot, postSharePreview } from '@/lib/post-share-types'
import { materialSharePreview, parseMaterialShareSnapshot } from '@/lib/material-share-types'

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
  const [conversationRows, friendTotal, growthLevels] = await Promise.all([
    prisma.conversation.findMany({
      where: { ConversationParticipant: { some: { userId: user.id, isDeleted: false } } },
      include: {
        ConversationParticipant: { select: { userId: true, lastReadAt: true, clearedAt: true, pinnedAt: true, isDeleted: true, User: { select: { id: true, uid: true, nickname: true, usernameModerationStatus: true, nicknameModerationStatus: true, nicknameViolationDisplay: true, bio: true, bioModerationStatus: true, experience: true, isOnline: true, lastActiveAt: true, createdAt: true, avatarUrl: true, Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true, bio: true, bioModerationStatus: true } } } } } },
        DirectMessage: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { id: true, content: true, moderationStatus: true, createdAt: true, senderId: true, type: true, imageUrl: true, stickerId: true, metadata: true, isDeleted: true } },
      },
    }),
    getConnectionCounts(user.id).then(counts => counts.mutual),
    listGrowthLevels().catch(() => [...defaultGrowthLevels]),
  ])
  // Sort by the latest visible message, then page.  Conversation.updatedAt is
  // intentionally not used: read markers and other metadata updates must not
  // move an old conversation above a newer one.
  const conversations = conversationRows
    .map((row) => {
      const participant = row.ConversationParticipant.find((item) => item.userId === user.id)
      const other = row.ConversationParticipant.find((item) => item.userId !== user.id && !item.isDeleted)
      const latest = row.DirectMessage[0]
      // Opening a contact can create an empty Conversation. It is not a chat
      // until a message exists. A cleared conversation stays hidden
      // for this participant until a newer message is written.
      if (!participant || !other || !latest) return null
      if (participant.clearedAt && latest.createdAt <= participant.clearedAt) return null
      return row
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((left, right) => compareFriendConversationOrder(
      {
        latestMessageAt: left.DirectMessage[0]?.createdAt || null,
        fallbackAt: left.createdAt,
        stableId: left.id,
        isPinned: Boolean(left.ConversationParticipant.find((participant) => participant.userId === user.id)?.pinnedAt),
      },
      {
        latestMessageAt: right.DirectMessage[0]?.createdAt || null,
        fallbackAt: right.createdAt,
        stableId: right.id,
        isPinned: Boolean(right.ConversationParticipant.find((participant) => participant.userId === user.id)?.pinnedAt),
      },
    ))
    .slice(0, 30)
  const participants = conversations.map((row) => ({
    conversationId: row.id,
    lastReadAt: row.ConversationParticipant.find((participant) => participant.userId === user.id)?.lastReadAt || null,
    clearedAt: row.ConversationParticipant.find((participant) => participant.userId === user.id)?.clearedAt || null,
  }))
  const oldestReadAt = participants.some((item) => !item.lastReadAt)
    ? null
    : participants.reduce<Date | null>((oldest, item) => !oldest || (item.lastReadAt && item.lastReadAt < oldest) ? item.lastReadAt : oldest, null)
  const oldestClearedAt = participants.some((item) => !item.clearedAt)
    ? null
    : participants.reduce<Date | null>((oldest, item) => !oldest || (item.clearedAt && item.clearedAt < oldest) ? item.clearedAt : oldest, null)
  const oldestBoundary = oldestReadAt && oldestClearedAt
    ? (oldestReadAt < oldestClearedAt ? oldestReadAt : oldestClearedAt)
    : oldestReadAt || oldestClearedAt
  const incoming = conversations.length ? await prisma.directMessage.findMany({
    where: {
      conversationId: { in: conversations.map((row) => row.id) },
      senderId: { not: user.id },
      isDeleted: false,
      ...countableDirectMessageWhere,
      ...(oldestBoundary ? { createdAt: { gt: oldestBoundary } } : {}),
    },
    select: { conversationId: true, createdAt: true },
  }) : []
  const readByConversation = new Map(participants.map((item) => [item.conversationId, item.lastReadAt]))
  const clearedByConversation = new Map(participants.map((item) => [item.conversationId, item.clearedAt]))
  const unreadByConversation = new Map<string, number>()
  incoming.forEach((message) => {
    const lastReadAt = readByConversation.get(message.conversationId)
    const clearedAt = clearedByConversation.get(message.conversationId)
    if ((!clearedAt || message.createdAt > clearedAt) && (!lastReadAt || message.createdAt > lastReadAt)) unreadByConversation.set(message.conversationId, (unreadByConversation.get(message.conversationId) || 0) + 1)
  })
  const otherUserIds = conversations.flatMap((row) => row.ConversationParticipant
    .filter((participant) => participant.userId !== user.id)
    .map((participant) => participant.userId))
  const [remarkMap, equippedBadges] = await Promise.all([
    loadFriendRemarkMap(user.id, otherUserIds),
    getEquippedBadgesForUsers(otherUserIds),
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
      otherUser,
      latestMessage,
      unreadCount: unreadByConversation.get(row.id) || 0,
    }
  }), friendTotal }, { headers: privateHeaders })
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
  if (!relation.isMutual && !relation.isFollowing) {
    return NextResponse.json({ code: 'NOT_FRIEND', message: '只能给好友发送私信' }, { status: 403, headers: privateHeaders })
  }
  const conversation = await prisma.$transaction((tx) => ensureFriendConversation(tx, user.id, target.id), { timeout: 15_000, maxWait: 5_000 })
  return NextResponse.json({ conversation }, { headers: privateHeaders })
}
