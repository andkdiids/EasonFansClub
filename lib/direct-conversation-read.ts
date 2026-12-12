import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { actionableDirectMessagesByConversation } from '@/lib/direct-message-unread-policy'
export { directMessageVisibleAfterClear as directPositionAfterClear } from '@/lib/direct-message-unread-policy'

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

// Flip only after the compatible schema and runtime have shipped. A rollback
// must keep assigning sequences to conversations that have already started.
const START_DIRECT_MESSAGE_SEQUENCES = true

export function directConversationReadMenuEnabled() {
  if (process.env.NODE_ENV === 'test') {
    const override = process.env.DIRECT_SEQUENCE_QA_ACTIVATED
    if (override === '0' || override === '1') return override === '1'
  }
  return START_DIRECT_MESSAGE_SEQUENCES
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
  if (!directConversationReadMenuEnabled()) {
    const current = await lockDirectConversation(tx, conversationId)
    if (current === null) throw new Error('Direct conversation disappeared before message allocation')
    if (current === BigInt(0)) return null
  }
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
  tx: Prisma.TransactionClient, conversationId: string, userId: string, sequence: bigint | null, now: Date,
) {
  // The caller holds the parent row lock. Preserve legacy readAt without turning a new message into wall-clock read.
  await tx.$executeRaw`
    UPDATE ConversationParticipant
    SET lastReadSequence = GREATEST(lastReadSequence, ${sequence ?? BigInt(0)}),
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
    if (updated) {
      const applied = await tx.conversationParticipant.updateMany({
        where: { conversationId, userId, isDeleted: false },
        data: { lastReadAt: readAt, lastReadSequence: latestReadSequence },
      })
      if (!applied.count) return { ok: false, reason: 'CONVERSATION' } as const
    }
    return { ok: true, readAt, readSequence: latestReadSequence.toString(), updated } as const
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
  if (!result.ok) return result
  // An independent count failure must not turn an already committed read into a false failure.
  const counts = await actionableDirectMessagesByConversation(prisma, userId, [conversationId], true).catch(() => null)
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
    const applied = await tx.conversationParticipant.updateMany({
      where: { conversationId, userId, isDeleted: false },
      data: {
        clearedAt, clearedSequence: sequence,
        lastReadAt: viewer.lastReadAt && viewer.lastReadAt > clearedAt ? viewer.lastReadAt : clearedAt,
        lastReadSequence: viewer.lastReadSequence > sequence ? viewer.lastReadSequence : sequence,
      },
    })
    return applied.count ? { clearedAt, clearedSequence: sequence.toString() } : null
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
}

/** Uses fixed dm/cp aliases shared with authoritative quote authorization. */
export const directClearBoundarySql = Prisma.sql`(
  (dm.sequence IS NOT NULL AND dm.sequence > cp.clearedSequence)
  OR (dm.sequence IS NULL AND (cp.clearedAt IS NULL OR dm.createdAt > cp.clearedAt))
)`
