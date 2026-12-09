import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { RELATIONSHIP_DM_SOURCE_PREFIX } from '@/lib/direct-message-unread-policy'

export const directReceiptSelect = {
  lastReadAt: true, clearedAt: true, lastReadSequence: true, clearedSequence: true,
} as const

type ReadMarker = {
  lastReadAt: Date | null
  clearedAt: Date | null
  lastReadSequence: bigint
  clearedSequence: bigint
}
type Position = { sequence: bigint | null; createdAt: Date }

export function directPositionAfterClear(message: Position, viewer: Pick<ReadMarker, 'clearedSequence' | 'clearedAt'>) {
  return message.sequence !== null
    ? message.sequence > viewer.clearedSequence
    : !viewer.clearedAt || message.createdAt > viewer.clearedAt
}

export function directPositionReadAt(message: Position, reader: Pick<ReadMarker, 'lastReadAt' | 'lastReadSequence'> | undefined) {
  if (!reader?.lastReadAt) return null
  const read = message.sequence !== null
    ? message.sequence <= reader.lastReadSequence
    : message.createdAt <= reader.lastReadAt
  return read ? reader.lastReadAt.toISOString() : null
}

export function directVisibleAfterClear(viewer: Pick<ReadMarker, 'clearedSequence' | 'clearedAt'> | undefined): Prisma.DirectMessageWhereInput {
  if (!viewer || (!viewer.clearedAt && viewer.clearedSequence === BigInt(0))) return {}
  return { OR: [
    { sequence: { gt: viewer.clearedSequence } },
    { sequence: null, ...(viewer.clearedAt ? { createdAt: { gt: viewer.clearedAt } } : {}) },
  ] }
}

/** Keep the row lock until the direct message and all related writes are committed. */
export async function allocateDirectMessageSequence(tx: Prisma.TransactionClient, conversationId: string) {
  const updated = await tx.conversation.update({
    where: { id: conversationId }, data: { lastMessageSequence: { increment: 1 } },
    select: { lastMessageSequence: true },
  })
  return updated.lastMessageSequence
}

async function lockDirectConversation(tx: Prisma.TransactionClient, conversationId: string) {
  const rows = await tx.$queryRaw<Array<{ lastMessageSequence: bigint }>>`
    SELECT lastMessageSequence FROM Conversation WHERE id = ${conversationId} FOR UPDATE
  `
  return rows[0]?.lastMessageSequence ?? null
}

export async function advanceDirectSenderRead(
  tx: Prisma.TransactionClient, conversationId: string, userId: string, sequence: bigint, now: Date,
) {
  // The caller holds the parent row lock. Preserve legacy readAt without turning a new message into wall-clock read.
  await tx.$executeRaw`
    UPDATE ConversationParticipant
    SET lastReadSequence = GREATEST(lastReadSequence, ${sequence}),
        lastReadAt = GREATEST(COALESCE(lastReadAt, ${now}), ${now}), isDeleted = FALSE
    WHERE conversationId = ${conversationId} AND userId = ${userId}
  `
}

export type DirectReadMutation =
  | { ok: false; reason: 'CONVERSATION' | 'MESSAGE' }
  | { ok: true; readAt: Date | null; readSequence: string; unreadCount: number | null; updated: boolean }

export async function markDirectConversationRead(userId: string, conversationId: string, messageId: string): Promise<DirectReadMutation> {
  const result = await prisma.$transaction(async (tx) => {
    const key = { conversationId_userId: { conversationId, userId } }
    // Keep outsiders off the parent write lock; re-check after acquisition.
    const member = await tx.conversationParticipant.findUnique({ where: key, select: { isDeleted: true } })
    if (!member || member.isDeleted || await lockDirectConversation(tx, conversationId) === null)
      return { ok: false, reason: 'CONVERSATION' } as const
    const viewer = await tx.conversationParticipant.findUnique({
      where: key, select: { ...directReceiptSelect, isDeleted: true },
    })
    if (!viewer || viewer.isDeleted) return { ok: false, reason: 'CONVERSATION' } as const
    const message = await tx.directMessage.findFirst({
      where: { id: messageId, conversationId, ...directVisibleAfterClear(viewer) },
      select: { createdAt: true, sequence: true },
    })
    if (!message) return { ok: false, reason: 'MESSAGE' } as const
    const readAt = viewer.lastReadAt && viewer.lastReadAt > message.createdAt ? viewer.lastReadAt : message.createdAt
    const latestReadSequence = message.sequence !== null && message.sequence > viewer.lastReadSequence
      ? message.sequence : viewer.lastReadSequence
    const updated = latestReadSequence !== viewer.lastReadSequence || !viewer.lastReadAt || readAt > viewer.lastReadAt
    if (updated) await tx.conversationParticipant.update({ where: key, data: { lastReadAt: readAt, lastReadSequence: latestReadSequence } })
    return { ok: true, readAt, readSequence: latestReadSequence.toString(), updated } as const
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
  if (!result.ok) return result
  // An independent count failure must not turn an already committed read into a false failure.
  const counts = await countUnreadDirectConversations(userId, [conversationId]).catch(() => null)
  return { ...result, unreadCount: counts ? counts.get(conversationId) ?? 0 : null }
}

export async function clearDirectConversation(userId: string, conversationId: string) {
  return prisma.$transaction(async (tx) => {
    const key = { conversationId_userId: { conversationId, userId } }
    const member = await tx.conversationParticipant.findUnique({ where: key, select: { isDeleted: true } })
    if (!member || member.isDeleted) return null
    const sequence = await lockDirectConversation(tx, conversationId)
    if (sequence === null) return null
    const viewer = await tx.conversationParticipant.findUnique({ where: key, select: { ...directReceiptSelect, isDeleted: true } })
    if (!viewer || viewer.isDeleted) return null
    const clearedAt = new Date(Math.max(Date.now(), viewer.clearedAt?.getTime() ?? 0))
    await tx.conversationParticipant.update({ where: key, data: {
      clearedAt, clearedSequence: sequence,
      lastReadAt: viewer.lastReadAt && viewer.lastReadAt > clearedAt ? viewer.lastReadAt : clearedAt,
      lastReadSequence: viewer.lastReadSequence > sequence ? viewer.lastReadSequence : sequence,
    } })
    return { clearedAt, clearedSequence: sequence.toString() }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

/** Relationship greetings stay in history but are not unread direct messages. */
export const directCountableMessageSql = Prisma.sql`NOT (
  dm.type = 'SYSTEM' AND LEFT(COALESCE(dm.clientMessageId, ''), ${RELATIONSHIP_DM_SOURCE_PREFIX.length}) = ${RELATIONSHIP_DM_SOURCE_PREFIX}
)`

/** Uses the known aliases dm (message) and cp (viewer participant), not request input. */
export const directUnreadBoundarySql = Prisma.sql`(
  (dm.sequence IS NOT NULL AND dm.sequence > cp.lastReadSequence AND dm.sequence > cp.clearedSequence)
  OR (dm.sequence IS NULL AND (cp.lastReadAt IS NULL OR dm.createdAt > cp.lastReadAt)
    AND (cp.clearedAt IS NULL OR dm.createdAt > cp.clearedAt))
)`

export async function countUnreadDirectConversations(userId: string, conversationIds: string[]) {
  const ids = [...new Set(conversationIds)]
  if (!ids.length) return new Map<string, number>()
  const rows = await prisma.$queryRaw<Array<{ conversationId: string; unreadCount: bigint }>>`
    SELECT dm.conversationId, COUNT(*) AS unreadCount
    FROM DirectMessage dm
    JOIN ConversationParticipant cp ON cp.conversationId = dm.conversationId AND cp.userId = ${userId}
    WHERE cp.isDeleted = FALSE AND dm.senderId <> ${userId} AND dm.isDeleted = FALSE
      AND dm.conversationId IN (${Prisma.join(ids)}) AND ${directCountableMessageSql} AND ${directUnreadBoundarySql}
    GROUP BY dm.conversationId
  `
  return new Map(rows.map(({ conversationId, unreadCount }) => [conversationId, Number(unreadCount)]))
}
