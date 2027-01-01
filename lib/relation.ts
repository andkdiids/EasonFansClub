import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { decideMessagePermission, type RelationFacts } from './direct-message-relation-policy'
import { lockRelationPair } from './relation-lock'

/**
 * FRIEND_RELATION_V3 — 全站唯一关系判断层。
 *
 * 权威模型：FriendFollow（followerId -> followedId）表示「关注」。
 * 兼容投影：Friendship（互关好友）、Follow（旧主页关注/粉丝）由同一事务维护，
 * 任何模块都不应再直接读取投影表来判断关系。
 */

export const relationActiveUserWhere = {
  status: 'ACTIVE' as const,
  isDeleted: false,
  Profile: { isNot: null },
}

export type PairRelation =
  | 'SELF'
  | 'BLOCKED'
  | 'MUTUAL'
  | 'FOLLOWING'
  | 'FOLLOW_BACK'
  | 'NONE'

export type ConversationRelation = {
  relation: PairRelation
  isFollowing: boolean
  isFollowedBy: boolean
  isMutual: boolean
  isBlocked: boolean
  firstMessageUsed: boolean
  canSendFirstMessage: boolean
  canSendNormalMessage: boolean
}

/** 拉黑优先于一切关系；任一方拉黑都视为 BLOCKED。 */
export async function isBlockedBetween(userAId: string, userBId: string) {
  if (userAId === userBId) return false
  const block = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: userAId, blockedId: userBId },
        { blockerId: userBId, blockedId: userAId },
      ],
    },
    select: { id: true },
  })
  return Boolean(block)
}

export async function isFollowing(followerId: string, followingId: string) {
  if (followerId === followingId) return false
  const row = await prisma.friendFollow.findUnique({
    where: { followerId_followedId: { followerId, followedId: followingId } },
    select: { id: true },
  })
  return Boolean(row)
}

export async function isFollowedBy(viewerId: string, targetId: string) {
  return isFollowing(targetId, viewerId)
}

/** 互关好友：两个方向都存在，且没有被拉黑。 */
export async function isMutualFriend(userAId: string, userBId: string) {
  if (userAId === userBId) return false
  const [forward, backward, blocked] = await Promise.all([
    isFollowing(userAId, userBId),
    isFollowing(userBId, userAId),
    isBlockedBetween(userAId, userBId),
  ])
  return forward && backward && !blocked
}

export async function getPairRelation(viewerId: string | null | undefined, targetId: string): Promise<PairRelation> {
  if (!viewerId) return 'NONE'
  if (viewerId === targetId) return 'SELF'
  const [blocked, forward, backward] = await Promise.all([
    isBlockedBetween(viewerId, targetId),
    isFollowing(viewerId, targetId),
    isFollowing(targetId, viewerId),
  ])
  if (blocked) return 'BLOCKED'
  if (forward && backward) return 'MUTUAL'
  if (forward) return 'FOLLOWING'
  if (backward) return 'FOLLOW_BACK'
  return 'NONE'
}

/** Resolve only the displayed targets, in two bounded queries. */
export async function getPairRelations(viewerId: string, targetIds: readonly string[]): Promise<Map<string, PairRelation>> {
  const ids = [...new Set(targetIds)].filter(id => id !== viewerId)
  const result = new Map<string, PairRelation>()
  if (targetIds.includes(viewerId)) result.set(viewerId, 'SELF')
  if (!ids.length) return result
  const [follows, blocks] = await Promise.all([
    prisma.friendFollow.findMany({
      where: { OR: [{ followerId: viewerId, followedId: { in: ids } }, { followedId: viewerId, followerId: { in: ids } }] },
      select: { followerId: true, followedId: true },
    }),
    prisma.block.findMany({
      where: { OR: [{ blockerId: viewerId, blockedId: { in: ids } }, { blockedId: viewerId, blockerId: { in: ids } }] },
      select: { blockerId: true, blockedId: true },
    }),
  ])
  const outgoing = new Set(follows.filter(row => row.followerId === viewerId).map(row => row.followedId))
  const incoming = new Set(follows.filter(row => row.followedId === viewerId).map(row => row.followerId))
  const blocked = new Set(blocks.map(row => row.blockerId === viewerId ? row.blockedId : row.blockerId))
  for (const id of ids) result.set(id, blocked.has(id) ? 'BLOCKED' : outgoing.has(id) ? (incoming.has(id) ? 'MUTUAL' : 'FOLLOWING') : incoming.has(id) ? 'FOLLOW_BACK' : 'NONE')
  return result
}

export async function getFollowingIds(userId: string, db: Pick<typeof prisma, 'friendFollow'> = prisma) {
  const rows = await db.friendFollow.findMany({
    where: { followerId: userId, User_FriendFollow_followedIdToUser: relationActiveUserWhere },
    select: { followedId: true },
  })
  return rows.map((row) => row.followedId)
}

export async function getFollowerIds(userId: string, db: Pick<typeof prisma, 'friendFollow'> = prisma) {
  const rows = await db.friendFollow.findMany({
    where: { followedId: userId, User_FriendFollow_followerIdToUser: relationActiveUserWhere },
    select: { followerId: true },
  })
  return rows.map((row) => row.followerId)
}

/** 好友 = 互相关注且未拉黑，只返回对端 id，供通讯录、顺大师等统一复用。 */
export async function getMutualFriendIds(userId: string, db: Pick<typeof prisma, 'friendFollow' | 'block'> = prisma) {
  const [following, followers, blockedIds] = await Promise.all([
    getFollowingIds(userId, db),
    getFollowerIds(userId, db),
    db.block
      .findMany({
        where: {
          OR: [{ blockerId: userId }, { blockedId: userId }],
        },
        select: { blockerId: true, blockedId: true },
      })
      .then((rows) => rows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId))),
  ])
  const followerSet = new Set(followers)
  const blockedSet = new Set(blockedIds)
  return following.filter((id) => followerSet.has(id) && !blockedSet.has(id))
}

export async function getConnectionCounts(userId: string) {
  const [following, followers, mutual] = await Promise.all([
    prisma.friendFollow.count({
      where: { followerId: userId, User_FriendFollow_followedIdToUser: relationActiveUserWhere },
    }),
    prisma.friendFollow.count({
      where: { followedId: userId, User_FriendFollow_followerIdToUser: relationActiveUserWhere },
    }),
    getMutualFriendIds(userId).then((ids) => ids.length),
  ])
  return { following, followers, mutual }
}

/** 单条主动消息额度是否尚未使用（持久化，取消关注再关注不重置）。 */
export async function firstMessageUsed(senderId: string, recipientId: string) {
  const row = await prisma.openingMessageQuota.findUnique({
    where: { senderId_recipientId: { senderId, recipientId } },
    select: { id: true },
  })
  return Boolean(row)
}

/** All permission consumers use the exact same direction-sensitive facts. */
type MessageRelationDb = Pick<Prisma.TransactionClient, 'user' | 'block' | 'friendFollow' | 'openingMessageQuota' | 'directMessage' | 'conversation'>
async function readMessageFacts(db: MessageRelationDb, senderId: string, recipientId: string): Promise<RelationFacts> {
  if (senderId === recipientId) return { active: false, blocked: true, following: false, followedBy: false, openingUsed: false, peerHasConsented: false }
  const [users, blocks, edges, quota] = await Promise.all([
    db.user.count({ where: { id: { in: [senderId, recipientId] }, status: 'ACTIVE', isDeleted: false } }),
    db.block.count({ where: { OR: [{ blockerId: senderId, blockedId: recipientId }, { blockerId: recipientId, blockedId: senderId }] } }),
    db.friendFollow.findMany({ where: { OR: [{ followerId: senderId, followedId: recipientId }, { followerId: recipientId, followedId: senderId }] }, select: { followerId: true } }),
    db.openingMessageQuota.findUnique({ where: { senderId_recipientId: { senderId, recipientId } }, select: { id: true } }),
  ])
  const following = edges.some(row => row.followerId === senderId)
  const followedBy = edges.some(row => row.followerId === recipientId)
  let peerHasConsented = false
  if (users === 2 && !blocks && following && !followedBy) {
    // Exact direct pair only. A real message from the followed user is their
    // consent to chat, even if they later recall that message. SYSTEM messages,
    // moderation violations and group messages cannot establish consent.
    const pairKey = [senderId, recipientId].sort().join(':')
    const pair = await db.conversation.findFirst({ where: { AND: [
      { OR: [{ pairKey }, { pairKey: null }] },
      { ConversationParticipant: { some: { userId: senderId } } },
      { ConversationParticipant: { some: { userId: recipientId } } },
      { ConversationParticipant: { every: { userId: { in: [senderId, recipientId] } } } },
    ] }, orderBy: [{ pairKey: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
    if (pair) peerHasConsented = Boolean(await db.directMessage.findFirst({ where: { conversationId: pair.id, senderId: recipientId, type: { not: 'SYSTEM' }, moderationStatus: 'NORMAL' }, select: { id: true } }))
  }
  return { active: users === 2, blocked: Boolean(blocks), following, followedBy, openingUsed: Boolean(quota), peerHasConsented }
}

export type MessagePermission =
  | { mode: 'NORMAL'; allowed: true }
  | { mode: 'FIRST'; allowed: true }
  | { mode: 'DENIED'; allowed: false; code: 'BLOCKED' | 'NOT_FRIEND' | 'QUOTA_USED'; message: string }

function messagePermission(facts: RelationFacts): MessagePermission {
  const result = decideMessagePermission(facts)
  if (result.allowed) return result.mode === 'NORMAL' ? { mode: 'NORMAL', allowed: true } : { mode: 'FIRST', allowed: true }
  const message = result.code === 'BLOCKED' ? '关系限制，无法发送消息' : result.code === 'QUOTA_USED' ? '已发送一条主动消息，等待对方回复后即可继续聊天。' : '请先关注对方，或向关注你的用户发送消息。'
  return { ...result, message }
}

export async function canSendFirstMessage(senderId: string, recipientId: string) {
  return (await getMessagePermission(senderId, recipientId)).mode === 'FIRST'
}
export async function canSendNormalMessage(senderId: string, recipientId: string) {
  return (await getMessagePermission(senderId, recipientId)).mode === 'NORMAL'
}
export async function getMessagePermission(senderId: string, recipientId: string): Promise<MessagePermission> {
  return messagePermission(await readMessageFacts(prisma, senderId, recipientId))
}

/** 在消息事务内原子消耗额度；唯一键保证并发/重复请求不会发出第二条。 */
export async function reserveFirstMessageQuota(
  tx: Prisma.TransactionClient,
  senderId: string,
  recipientId: string,
  conversationId: string,
  messageId: string,
) {
  await tx.openingMessageQuota.create({
    data: { senderId, recipientId, conversationId, messageId, consumedAt: new Date() },
  })
}

/** Return friendship separately from permission to communicate. */
export async function getConversationRelation(viewerId: string, otherUserId: string): Promise<ConversationRelation> {
  const facts = await readMessageFacts(prisma, viewerId, otherUserId)
  const permission = messagePermission(facts)
  const mutual = facts.following && facts.followedBy && !facts.blocked && facts.active
  const relation: PairRelation = viewerId === otherUserId ? 'SELF' : facts.blocked || !facts.active ? 'BLOCKED' : mutual ? 'MUTUAL' : facts.following ? 'FOLLOWING' : facts.followedBy ? 'FOLLOW_BACK' : 'NONE'
  return { relation, isFollowing: facts.following, isFollowedBy: facts.followedBy, isMutual: mutual, isBlocked: facts.blocked || !facts.active, firstMessageUsed: facts.openingUsed, canSendFirstMessage: permission.mode === 'FIRST', canSendNormalMessage: permission.mode === 'NORMAL' }
}

/** Caller holds pair locks until its message transaction commits. */
export async function lockedMessagePermission(tx: Prisma.TransactionClient, senderId: string, recipientId: string): Promise<MessagePermission> {
  await lockRelationPair(tx, senderId, recipientId)
  return messagePermission(await readMessageFacts(tx, senderId, recipientId))
}

/** Friend grouping is not a messaging permission. Keep its mutual-only predicate. */
export async function lockedMutualFriend(tx: Prisma.TransactionClient, senderId: string, recipientId: string): Promise<boolean> {
  await lockRelationPair(tx, senderId, recipientId)
  const [users, blocks, edges] = await Promise.all([
    tx.user.count({ where: { id: { in: [senderId, recipientId] }, status: 'ACTIVE', isDeleted: false } }),
    tx.block.count({ where: { OR: [{ blockerId: senderId, blockedId: recipientId }, { blockerId: recipientId, blockedId: senderId }] } }),
    tx.friendFollow.count({ where: { OR: [{ followerId: senderId, followedId: recipientId }, { followerId: recipientId, followedId: senderId }] } }),
  ])
  return users === 2 && blocks === 0 && edges === 2
}
