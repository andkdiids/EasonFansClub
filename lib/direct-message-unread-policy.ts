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
