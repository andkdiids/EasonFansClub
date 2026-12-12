import { Prisma } from '@prisma/client'

// Durable source marker written by the V2 and current friendship workflows.
// A user can send the same words or choose a similar client ID for real content.
export const RELATIONSHIP_DM_SOURCE_PREFIX = 'mutual-follow:'

export const countableDirectMessageWhere = {
  OR: [
    { type: { not: 'SYSTEM' } },
    { clientMessageId: null },
    { clientMessageId: { not: { startsWith: RELATIONSHIP_DM_SOURCE_PREFIX } } },
  ],
} satisfies Prisma.DirectMessageWhereInput

// Parallel predicate for the aggregate paths. Preserve unrelated SYSTEM rows
// (including NULL IDs) and ignore only the typed relationship placeholder.
export const countableDirectMessageSql = Prisma.sql`
  NOT (dm.type = 'SYSTEM' AND
    LEFT(COALESCE(dm.clientMessageId, ''), ${RELATIONSHIP_DM_SOURCE_PREFIX.length}) = ${RELATIONSHIP_DM_SOURCE_PREFIX})
`

// SQL aliases are canonical for every private unread consumer. A contact can
// only act on a conversation when another active participant still exists.
const actionablePeer = Prisma.sql`EXISTS (SELECT 1 FROM ConversationParticipant peer
  WHERE peer.conversationId = cp.conversationId AND peer.userId <> cp.userId AND peer.isDeleted = false)`
const unreadRowsForViewer = (userId: string, useReadSequence: boolean) => Prisma.sql`
  FROM ConversationParticipant cp
  INNER JOIN DirectMessage dm ON dm.conversationId = cp.conversationId
  WHERE cp.userId = ${userId} AND cp.isDeleted = false
    AND dm.senderId <> cp.userId AND dm.isDeleted = false
    AND ${useReadSequence ? sequencedUnreadBoundary : Prisma.sql`((cp.clearedAt IS NULL OR dm.createdAt > cp.clearedAt)
    AND (cp.lastReadAt IS NULL OR dm.createdAt > cp.lastReadAt))`}`

/** Opt-in only after additive migration and all message writers are sequence-aware. */
const sequencedUnreadBoundary = Prisma.sql`(
  (dm.sequence IS NOT NULL AND dm.sequence > cp.lastReadSequence AND dm.sequence > cp.clearedSequence)
  OR (dm.sequence IS NULL AND (cp.lastReadAt IS NULL OR dm.createdAt > cp.lastReadAt)
    AND (cp.clearedAt IS NULL OR dm.createdAt > cp.clearedAt))
)`

export const directMessageSequenceOrder = [
  { sequence: 'desc' }, { createdAt: 'desc' }, { id: 'desc' },
] satisfies Prisma.DirectMessageOrderByWithRelationInput[]

export function directMessageVisibleAfterClear(
  message: { createdAt: Date; sequence: bigint | null },
  viewer: { clearedAt: Date | null; clearedSequence: bigint },
) {
  return message.sequence === null
    ? viewer.clearedAt === null || message.createdAt > viewer.clearedAt
    : message.sequence > viewer.clearedSequence
}

type UnreadDb = Pick<import('@prisma/client').PrismaClient, '$queryRaw'>

export async function countActionableDirectMessages(db: UnreadDb, userId: string, useReadSequence = false) {
  const rows = await db.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count
    ${unreadRowsForViewer(userId, useReadSequence)} AND ${actionablePeer} AND ${countableDirectMessageSql}`
  return Number(rows[0]?.count ?? 0)
}

export async function actionableDirectMessagesByConversation(db: UnreadDb, userId: string, conversationIds?: readonly string[], useReadSequence = false) {
  if (conversationIds?.length === 0) return new Map<string, number>()
  const scope = conversationIds ? Prisma.sql`AND cp.conversationId IN (${Prisma.join(conversationIds)})` : Prisma.empty
  const rows = await db.$queryRaw<{ conversationId: string; count: bigint }[]>`SELECT cp.conversationId, COUNT(*) AS count
    ${unreadRowsForViewer(userId, useReadSequence)} AND ${actionablePeer} AND ${countableDirectMessageSql} ${scope}
    GROUP BY cp.conversationId`
  return new Map(rows.map(row => [row.conversationId, Number(row.count)]))
}

/** On-demand counts only, bounded to the authenticated viewer. Never return IDs or message material. */
export async function inspectDirectMessageUnreadCounts(db: UnreadDb, userId: string, useReadSequence = false) {
  const rows = await db.$queryRaw<{ actionable: bigint; automaticGreeting: bigint; unavailablePeer: bigint }[]>`SELECT
    COUNT(CASE WHEN ${countableDirectMessageSql} AND ${actionablePeer} THEN 1 END) AS actionable,
    COUNT(CASE WHEN NOT (${countableDirectMessageSql}) THEN 1 END) AS automaticGreeting,
    COUNT(CASE WHEN ${countableDirectMessageSql} AND NOT (${actionablePeer}) THEN 1 END) AS unavailablePeer
    ${unreadRowsForViewer(userId, useReadSequence)}`
  return { actionable: Number(rows[0]?.actionable ?? 0), automaticGreeting: Number(rows[0]?.automaticGreeting ?? 0), unavailablePeer: Number(rows[0]?.unavailablePeer ?? 0) }
}
