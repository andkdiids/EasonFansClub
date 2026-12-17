import { Prisma } from '@prisma/client'
import { lockRelationPair, withRelationRetry } from '@/lib/relation-lock'
import { prisma } from '@/lib/prisma'
import { RELATIONSHIP_DM_SOURCE_PREFIX } from '@/lib/direct-message-unread-policy'
import { allocateDirectMessageSequence } from '@/lib/direct-conversation-read'
// Imported from the browser-safe key module, not from '@/lib/notifications':
// that module owns Prisma queries and badge lookups, and pulling it in would
// carry `node:crypto` (via badge-service) into any bundle that reaches friends.
import { getFriendRequestNotificationKey } from '@/lib/notification-keys'
import { emitRealtimeMany } from '@/lib/realtime'
import { followTransaction, startFollowMeasurement } from '@/lib/follow-observability'
import { evaluateFollowPairRead, followNoticeQuery, followNoticeTitles, pairEligibilityQuery } from '@/lib/follow-pair-reads'
import { safeNotificationWrite } from '@/lib/notification-transaction'
import { createNotificationWithDb } from '@/lib/notification-write'
import { completeTask } from '@/lib/growth-tasks/service'
import { invalidateCheckInMessagesCache } from '@/lib/checkin-messages'
import { getMutualFriendIds, isMutualFriend, getPairRelation as getCanonicalPairRelation } from '@/lib/relation'

const FOLLOW_NOTIFICATION_COOLDOWN_MS = 5 * 60_000

export const activeUserWhere = {
  status: 'ACTIVE' as const,
  isDeleted: false,
  Profile: { isNot: null },
}

export function normalizeFriendPair(userId: string, otherUserId: string) {
  return [userId, otherUserId].sort() as [string, string]
}

/**
 * Resolve one direct conversation even for rows created before pairKey was
 * introduced. The participant shape is the legacy fallback; requiring both
 * members and no third member keeps group conversations out of this path.
 */
export async function ensureFriendConversation(
  tx: Prisma.TransactionClient,
  userId: string,
  otherUserId: string,
) {
  const [userAId, userBId] = normalizeFriendPair(userId, otherUserId)
  const pairKey = `${userAId}:${userBId}`
  let conversation = await tx.conversation.findUnique({
    where: { pairKey },
    select: { id: true, pairKey: true },
  })
  if (!conversation) {
    conversation = await tx.conversation.findFirst({
      where: {
        AND: [
          { ConversationParticipant: { some: { userId: userAId } } },
          { ConversationParticipant: { some: { userId: userBId } } },
          { ConversationParticipant: { every: { userId: { in: [userAId, userBId] } } } },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, pairKey: true },
    })
  }
  if (!conversation) {
    conversation = await tx.conversation.upsert({
      where: { pairKey },
      update: {},
      create: { pairKey },
      select: { id: true, pairKey: true },
    })
  } else if (!conversation.pairKey) {
    conversation = await tx.conversation.update({
      where: { id: conversation.id },
      data: { pairKey },
      select: { id: true, pairKey: true },
    })
  }

  for (const participantUserId of [userAId, userBId]) {
    await tx.conversationParticipant.upsert({
      where: { conversationId_userId: { conversationId: conversation.id, userId: participantUserId } },
      update: { isDeleted: false },
      create: { conversationId: conversation.id, userId: participantUserId },
    })
  }
  return conversation
}

export async function getFriendIds(userId: string) {
  return getMutualFriendIds(userId)
}

/**
 * Returns only private friend-follow marks that still point at a current friend.
 * Keeping the friendship ids as the input makes the friendship permission check
 * explicit at every caller and prevents stale follow rows from affecting reads.
 */
export async function getFriendFollowedIds(userId: string, friendIds: string[]) {
  const ids = [...new Set(friendIds)].filter((id) => id && id !== userId)
  if (!ids.length) return []

  const follows = await prisma.friendFollow.findMany({
    where: { followerId: userId, followedId: { in: ids } },
    select: { followedId: true },
  })
  return follows.map((item) => item.followedId)
}

export const friendUserSelect = {
  id: true,
  uid: true,
  nickname: true,
  avatarUrl: true,
  bio: true,
  gender: true,
  customGender: true,
  status: true,
  isDeleted: true,
  Profile: {
    select: {
      displayName: true,
      avatarUrl: true,
      bio: true,
    },
  },
}


/**
 * ── 双向关注好友机制（V2） ─────────────────────────────────────────────
 *
 * 关系模型：FriendFollow 是唯一的用户主动关系；Friendship 变成「互相关注」
 * 的派生物，由 followUser / unfollowUser 在事务内维护。所有依赖好友身份的
 * 既有功能（私聊、通讯录、顺大师指定好友、成长任务、年度报告、生日提醒、
 * Android App 接口）继续读取 Friendship，语义自动正确，无需改判定逻辑。
 *
 * A 关注 B：仅写一条 FriendFollow（B 无需审核）。B 已关注 A 时：
 * - 尝试创建 Friendship（唯一约束兜住并发，只有真正建链的事务发系统消息）；
 * - 复用/创建双方私聊会话，写入一条 SYSTEM 消息（clientMessageId 幂等）；
 * - 首个好友任务沿用 completeTask（任务系统自带去重）。
 * 取消关注：删除自己的关注；若存在派生好友关系则一并删除并同步解除双方
 * 通讯录成员关系；会话与历史消息一律保留。
 */

const MUTUAL_FOLLOW_MESSAGE_PREFIX = RELATIONSHIP_DM_SOURCE_PREFIX
const MUTUAL_FOLLOW_MESSAGE = '我们已是好友，让我们开始聊天吧！'

export type FollowRelation = 'MUTUAL' | 'FOLLOWING'

export function mutualFollowMessageClientMessageId(userAId: string, userBId: string) {
  return `${MUTUAL_FOLLOW_MESSAGE_PREFIX}${userAId}:${userBId}`
}

async function writeMutualFollowSystemMessage(
  tx: Prisma.TransactionClient,
  conversationId: string,
  userAId: string,
  userBId: string,
) {
  // 幂等键只由用户对决定：同一组用户重复回关/重新关注不会重复发系统消息。
  const clientMessageId = mutualFollowMessageClientMessageId(userAId, userBId)
  const key = { senderId_clientMessageId: { senderId: userAId, clientMessageId } }
  const select = { id: true, createdAt: true } as const
  const existing = await tx.directMessage.findUnique({ where: key, select })
  const message = existing ?? await tx.directMessage.upsert({
    where: key,
    update: {},
    create: {
      conversationId,
      senderId: userAId,
      type: 'SYSTEM',
      sequence: await allocateDirectMessageSequence(tx, conversationId),
      content: MUTUAL_FOLLOW_MESSAGE,
      clientMessageId,
    },
    select,
  })
  await tx.conversation.updateMany({
    where: {
      id: conversationId,
      OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: message.createdAt } }],
    },
    data: { lastMessageAt: message.createdAt },
  })
  return message.id
}

export type FollowUserResult = {
  relation: FollowRelation
  /** 本次操作是否新建了好友关系（用于发通知，迁移/重试不重复触发）。 */
  friendshipCreated: boolean
}

/**
 * 关注 targetId：无需对方审核。对方已关注自己时自动建立好友关系。
 * 返回 friendCreated=true 的事务是唯一发系统消息与通知的一方。
 */
export async function followUser(
  currentUser: { id: string; nickname: string },
  targetId: string,
  acceptedRequestId?: string,
): Promise<{ status: 200 | 400 | 403 | 404; body: Record<string, unknown> }> {
  const metric = startFollowMeasurement()
  if (!metric) return followUserCore(currentUser, targetId, acceptedRequestId)
  let outcome: 'ok' | 'denied' | 'error' = 'error'
  try {
    const response = await followUserCore(currentUser, targetId, acceptedRequestId, metric)
    outcome = response.status === 200 ? 'ok' : 'denied'
    return response
  } finally {
    metric.finish(outcome)
  }
}

async function followUserCore(
  currentUser: { id: string; nickname: string },
  targetId: string,
  acceptedRequestId?: string,
  metric?: ReturnType<typeof startFollowMeasurement>,
): Promise<{ status: 200 | 400 | 403 | 404; body: Record<string, unknown> }> {
  if (targetId === currentUser.id) {
    return { status: 400, body: { ok: false, message: '不能关注自己' } }
  }
  const target = await prisma.user.findFirst({
    where: { id: targetId, ...activeUserWhere },
    select: { id: true, nickname: true },
  })
  if (!target) return { status: 404, body: { ok: false, message: '用户不存在或不可用' } }

  const block = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: currentUser.id, blockedId: targetId },
        { blockerId: targetId, blockedId: currentUser.id },
      ],
    },
    select: { id: true },
  })
  if (block) return { status: 403, body: { ok: false, message: '无法关注该用户' } }

  const [userAId, userBId] = normalizeFriendPair(currentUser.id, targetId)
  metric?.preflight()
  const combinedReads = process.env.FOLLOW_COMBINED_PAIR_READS === '1'
  const lockPair = async (tx: Prisma.TransactionClient, locked: (start: number) => void) => {
    const start = metric?.start()
    try { await lockRelationPair(tx, currentUser.id, targetId) }
    finally { if (start !== undefined) locked(start) }
  }
  const outcome = await withRelationRetry(() => followTransaction(metric, 'relation', (entered, locked) => prisma.$transaction(async (tx) => {
    entered()
    await lockPair(tx, locked)
    const guardStart = metric?.start()
    let allowed: boolean
    try {
      if (combinedReads) allowed = await evaluateFollowPairRead(tx, pairEligibilityQuery(currentUser.id, targetId))
      else {
        const eligible = await tx.user.count({ where: { id: { in: [currentUser.id, targetId] }, ...activeUserWhere } })
        const blocked = await tx.block.count({ where: { OR: [
          { blockerId: currentUser.id, blockedId: targetId },
          { blockerId: targetId, blockedId: currentUser.id },
        ] } })
        allowed = eligible === 2 && blocked === 0
      }
    } finally {
      if (guardStart !== undefined) metric?.observe('relation_guard', guardStart)
    }
    if (!allowed) return { denied: true as const, relation: 'FOLLOWING' as FollowRelation, friendshipCreated: false, conversationId: null }

    if (acceptedRequestId) {
      const accepted = await tx.friendRequest.updateMany({ where: { id: acceptedRequestId, senderId: targetId, receiverId: currentUser.id, status: 'PENDING' }, data: { status: 'ACCEPTED' } })
      if (accepted.count !== 1) throw new Error('FRIEND_REQUEST_ALREADY_PROCESSED')
    }
    const previousFollow = await tx.friendFollow.findUnique({
      where: { followerId_followedId: { followerId: currentUser.id, followedId: targetId } }, select: { id: true },
    })
    const writtenFollow = await tx.friendFollow.upsert({
      where: { followerId_followedId: { followerId: currentUser.id, followedId: targetId } },
      update: {},
      create: { followerId: currentUser.id, followedId: targetId },
    })
    // Follow 是旧主页关注/粉丝接口的兼容投影，必须与权威 FriendFollow 同事务写入。
    await tx.follow.upsert({
      where: { followerId_followingId: { followerId: currentUser.id, followingId: targetId } },
      update: {},
      create: { followerId: currentUser.id, followingId: targetId },
    })

    const reverse = await tx.friendFollow.findUnique({
      where: { followerId_followedId: { followerId: targetId, followedId: currentUser.id } },
      select: { id: true },
    })
    if (!reverse) {
      const used = await tx.openingMessageQuota.findUnique({ where: { senderId_recipientId: { senderId: currentUser.id, recipientId: targetId } }, select: { id: true } })
      return { relation: 'FOLLOWING' as FollowRelation, friendshipCreated: false, conversationId: null, followCreated: !previousFollow, followId: writtenFollow.id, canSendFirstMessage: !used }
    }

    // 互相关注：建立派生好友关系。唯一约束兜住并发——只有真正 create 成功的
    // 事务才负责会话、系统消息与通知（重复点击/网络重试不会重复生成）。
    let friendshipId: string
    let created = false
    try {
      const friendship = await tx.friendship.create({ data: { userAId, userBId }, select: { id: true } })
      friendshipId = friendship.id
      created = true
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
      const existing = await tx.friendship.findUnique({
        where: { userAId_userBId: { userAId, userBId } },
        select: { id: true },
      })
      if (!existing) throw error
      friendshipId = existing.id
    }

    let conversationId: string | null = null
    if (created) {
      const conversation = await ensureFriendConversation(tx, currentUser.id, targetId)
      conversationId = conversation.id
      await writeMutualFollowSystemMessage(tx, conversation.id, userAId, userBId)
      await completeTask(tx, { userId: currentUser.id, taskCode: 'FIRST_FRIEND', periodKey: 'ALL', sourceEventId: friendshipId })
      await completeTask(tx, { userId: targetId, taskCode: 'FIRST_FRIEND', periodKey: 'ALL', sourceEventId: friendshipId })
    }
    return { relation: 'MUTUAL' as FollowRelation, friendshipCreated: created, conversationId, followCreated: !previousFollow }
  }, { timeout: 15_000, maxWait: 5_000 })), metric?.retry)

  if ('denied' in outcome) return { status: 403, body: { ok: false, message: '无法关注该用户' } }
  invalidateCheckInMessagesCache()

  const becameMutual = outcome.friendshipCreated
  if (becameMutual || (outcome.relation === 'FOLLOWING' && 'followCreated' in outcome && outcome.followCreated)) {
    const notice = await safeNotificationWrite(
      () => withRelationRetry(() => followTransaction(metric, 'notice', (entered, locked) => prisma.$transaction(async (tx) => {
        entered()
        await lockPair(tx, locked)
        const guardStart = metric?.start()
        try {
          if (combinedReads) {
            const since = new Date(Date.now() - FOLLOW_NOTIFICATION_COOLDOWN_MS)
            if (!(await evaluateFollowPairRead(tx, followNoticeQuery(currentUser.id, targetId, since, followNoticeTitles)))) return
          } else {
            const stillFollowing = await tx.friendFollow.findUnique({
              where: { followerId_followedId: { followerId: currentUser.id, followedId: targetId } },
              select: { id: true },
            })
            if (!stillFollowing) return
            const recent = await tx.notification.findFirst({
              where: {
                recipientId: targetId,
                actorId: currentUser.id,
                type: 'FOLLOW',
                title: { in: [...followNoticeTitles] },
                createdAt: { gte: new Date(Date.now() - FOLLOW_NOTIFICATION_COOLDOWN_MS) },
              },
              select: { id: true },
            })
            if (recent) return
          }
        } finally {
          if (guardStart !== undefined) metric?.observe('notice_guard', guardStart)
        }
        await createNotificationWithDb(tx, {
          data: {
            recipientId: targetId,
            actorId: currentUser.id,
            type: 'FOLLOW',
            title: becameMutual ? '你们互相关注啦' : '新的关注',
            content: becameMutual
              ? `${currentUser.nickname} 关注了你，你们已成为好友`
              : `${currentUser.nickname} 关注了你`,
            link: '/friends#relations',
          },
        })
      }, { timeout: 15_000, maxWait: 5_000 })), metric?.retry),
      { operation: 'follow-created', userId: targetId, notificationType: 'FOLLOW' },
    )
    if (notice === null) metric?.noticeError()
    emitRealtimeMany(becameMutual ? [currentUser.id, targetId] : [targetId], 'friend-request', {})
  }

  return {
    status: 200,
    body: {
      ok: true,
      relation: outcome.relation,
      isFriend: outcome.relation === 'MUTUAL',
      followed: true,
      followDelta: outcome.followCreated ? 1 : 0,
      friendshipCreated: outcome.friendshipCreated,
      // App API compatibility: legacy followers/following paths stay unchanged;
      // new explicit fields let future clients avoid client-side guessing.
      mutual: outcome.relation === 'MUTUAL',
      friendshipStatus: outcome.relation === 'MUTUAL' ? 'FRIEND' : 'FOLLOWING',
      canSendFirstMessage: Boolean(outcome.relation === 'FOLLOWING' && 'canSendFirstMessage' in outcome && outcome.canSendFirstMessage),
    },
  }
}

/**
 * 取消关注：双向好友关系立即解除；保留对方尚未取消的单向关注；
 * 同步解除双方通讯录成员关系；会话与历史消息保留。
 */
export async function unfollowUser(
  viewerId: string,
  targetId: string,
): Promise<{ status: 200 | 400; body: Record<string, unknown> }> {
  if (targetId === viewerId) {
    return { status: 400, body: { ok: false, message: '不能取消关注自己' } }
  }
  const removed = await withRelationRetry(() => prisma.$transaction(async (tx) => {
    await lockRelationPair(tx, viewerId, targetId)
    const [userAId, userBId] = normalizeFriendPair(viewerId, targetId)
    await tx.friendship.deleteMany({ where: { userAId, userBId } })
    await tx.friendGroupMember.deleteMany({
      where: {
        OR: [
          { ownerId: viewerId, friendId: targetId },
          { ownerId: targetId, friendId: viewerId },
        ],
      },
    })
    const { count } = await tx.friendFollow.deleteMany({ where: { followerId: viewerId, followedId: targetId } })
    await tx.follow.deleteMany({ where: { followerId: viewerId, followingId: targetId } })
    const reverse = await tx.friendFollow.findUnique({ where: { followerId_followedId: { followerId: targetId, followedId: viewerId } }, select: { id: true } })
    return { count, relation: reverse ? 'FOLLOW_BACK' : 'NONE' }
  }, { timeout: 15_000, maxWait: 5_000 }))

  invalidateCheckInMessagesCache()
  // Removing a relationship is private. Do not notify either party or emit a notification refresh.
  return { status: 200, body: { ok: true, followed: false, isFriend: false, unfollowed: true, followDelta: removed.count ? -1 : 0, relation: removed.relation } }
}

/** 查询两人之间的展示关系（供主页按钮与列表使用）。 */
export type PairRelation = 'SELF' | 'NONE' | 'FOLLOWING' | 'FOLLOW_BACK' | 'MUTUAL' | 'BLOCKED'

export async function getPairRelation(viewerId: string | null | undefined, targetId: string): Promise<PairRelation> {
  return viewerId ? getCanonicalPairRelation(viewerId, targetId) : 'NONE'
}

export async function createFriendRequest(
  currentUser: { id: string; nickname: string },
  receiverUid: number,
  message: string,
) {
  // 双向关注兼容层：旧版 App 仍会调用该接口。新版语义 = 直接关注（无需审核）。
  // message 仅保留签名兼容，不再作为申请理由写库。
  void message
  const receiver = await prisma.user.findFirst({
    where: { uid: receiverUid, ...activeUserWhere },
    select: { id: true, uid: true, nickname: true, Profile: true },
  })
  if (!receiver) return { status: 404 as const, body: { ok: false, message: '用户不存在' } }
  if (receiver.id === currentUser.id) return { status: 400 as const, body: { ok: false, message: '不能添加自己' } }

  if (await isMutualFriend(currentUser.id, receiver.id)) return { status: 409 as const, body: { ok: false, message: '你们已经是好友', status: 'FRIEND' } }

  const block = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: currentUser.id, blockedId: receiver.id },
        { blockerId: receiver.id, blockedId: currentUser.id },
      ],
    },
    select: { id: true },
  })
  if (block) return { status: 403 as const, body: { ok: false, code: 'FRIEND_REQUEST_BLOCKED', message: '无法关注该用户' } }

  const existingFollow = await prisma.friendFollow.findUnique({
    where: { followerId_followedId: { followerId: currentUser.id, followedId: receiver.id } },
    select: { id: true },
  })
  if (existingFollow) {
    return { status: 200 as const, body: { ok: true, message: '已关注对方', status: 'FOLLOWED', request: null } }
  }

  const result = await followUser(currentUser, receiver.id)
  if (result.status !== 200) return { status: result.status as 400 | 403 | 404, body: result.body }
  return {
    status: 201 as const,
    body: {
      ok: true,
      message: '已关注对方，对方回关后你们将成为好友',
      status: result.body.relation === 'MUTUAL' ? 'FRIEND' : 'FOLLOWED',
      request: null,
    },
  }
}

export async function decideFriendRequest(userId: string, requestId: string, action: 'accept' | 'reject') {
  // 双向关注兼容层：旧版 App 的「同意/拒绝」按钮。
  // accept = 回关（若对方尚未关注我则建立单向关注；互相关注时自动成为好友）；
  // reject = 仅把历史申请标记为 REJECTED，不产生任何关系变化。
  const request = await prisma.friendRequest.findFirst({
    where: {
      id: requestId,
      receiverId: userId,
      status: 'PENDING',
      User_FriendRequest_senderIdToUser: activeUserWhere,
    },
    select: { id: true, senderId: true, receiverId: true, createdAt: true },
  })
  if (!request) return { status: 404 as const, body: { message: '好友申请不存在或已处理' }, badgeEvaluationUserIds: [] as string[] }

  if (action === 'reject') await prisma.friendRequest.updateMany({
    where: { id: requestId, status: 'PENDING' },
    data: { status: 'REJECTED' },
  })

  const unread = await prisma.notification.findFirst({
    where: {
      recipientId: userId,
      type: 'FRIEND_REQUEST',
      key: getFriendRequestNotificationKey(requestId),
      readAt: null,
    },
    select: { id: true },
  })
  if (unread) {
    await prisma.notification.update({
      where: { id: unread.id },
      data: { isRead: true, readAt: new Date() },
    })
  }

  if (action !== 'accept') {
    emitRealtimeMany([request.senderId, request.receiverId], 'friend-request', { requestId })
    return { status: 200 as const, body: { ok: true, request: { id: requestId, status: 'REJECTED' } }, badgeEvaluationUserIds: [] as string[] }
  }

  const sender = await prisma.user.findFirst({
    where: { id: request.senderId, ...activeUserWhere },
    select: { id: true, nickname: true },
  })
  if (!sender) return { status: 404 as const, body: { message: '对方账号不可用' }, badgeEvaluationUserIds: [] as string[] }

  const followResult = await followUser({ id: userId, nickname: '' }, request.senderId, requestId)
  if (followResult.status !== 200) return { status: followResult.status as 400 | 403 | 404, body: followResult.body, badgeEvaluationUserIds: [] as string[] }
  return {
    status: 200 as const,
    body: { ok: true, request: { id: requestId, status: 'ACCEPTED' }, relation: followResult.body.relation },
    badgeEvaluationUserIds: followResult.body.friendshipCreated ? [request.senderId, request.receiverId] : [],
  }
}
