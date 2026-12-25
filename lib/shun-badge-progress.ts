import { Prisma } from '@prisma/client'

type TransferMetric = 'SHUN_STOLEN_TOTAL' | 'SHUN_VICTIM_TOTAL'
type ChallengeTransfer = { actorDelta: number | null; targetDelta: number | null; subsidy: number | null }

/** Only the opponent-funded portion counts, not a returned hold or system subsidy. */
export function shunChallengeTransferredAmount({ actorDelta, targetDelta, subsidy }: ChallengeTransfer) {
  if (actorDelta === null || targetDelta === null || subsidy === null ||
      ![actorDelta, targetDelta, subsidy].every(Number.isSafeInteger) ||
      subsidy < 0 || actorDelta + targetDelta !== subsidy) return 0
  if (actorDelta > 0 && targetDelta < 0) return -targetDelta
  if (targetDelta > 0 && actorDelta < 0) return -actorDelta
  return 0
}

/** One indexed query for both per-user and batched historical evaluation. */
export async function getShunTransferBadgeMetrics(db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  userIds: readonly string[], metric: TransferMetric): Promise<Map<string, number>> {
  const ids = [...new Set(userIds)]
  const result = new Map(ids.map(id => [id, 0]))
  if (!ids.length) return result
  const stolen = metric === 'SHUN_STOLEN_TOTAL'
  const ordinary = stolen ? Prisma.sql`actorId` : Prisma.sql`victimId`
  const winningActorOrLosingTarget = stolen ? Prisma.sql`actorId` : Prisma.sql`targetId`
  const winningTargetOrLosingActor = stolen ? Prisma.sql`targetId` : Prisma.sql`actorId`
  const settled = Prisma.sql`status IN ('SETTLED', 'TIMED_OUT')
    AND settledAt IS NOT NULL AND attemptRefunded = false AND actorId <> targetId
    AND kind IN ('TRUST', 'GUESS_AFFECTION')
    AND subsidy >= 0 AND actorDelta + targetDelta = subsidy`
  const rows = await db.$queryRaw<Array<{ userId: string; amount: unknown }>>`
    SELECT userId, SUM(amount) AS amount FROM (
      SELECT ${ordinary} AS userId, amount FROM ShunMasterRound
        WHERE ${ordinary} IN (${Prisma.join(ids)})
      UNION ALL
      SELECT ${winningActorOrLosingTarget} AS userId, -targetDelta AS amount
        FROM ShunExclusiveChallenge
        WHERE ${winningActorOrLosingTarget} IN (${Prisma.join(ids)})
          AND ${settled} AND actorDelta > 0 AND targetDelta < 0
      UNION ALL
      SELECT ${winningTargetOrLosingActor} AS userId, -actorDelta AS amount
        FROM ShunExclusiveChallenge
        WHERE ${winningTargetOrLosingActor} IN (${Prisma.join(ids)})
          AND ${settled} AND targetDelta > 0 AND actorDelta < 0
    ) AS transfers GROUP BY userId
  `
  for (const row of rows) {
    const n = Number(row.amount)
    if (result.has(row.userId) && Number.isSafeInteger(n)) result.set(row.userId, Math.max(0, n))
  }
  return result
}
