import type { Prisma } from '@prisma/client'

export const SHUN_DAILY_RECEIVE_LIMIT = 7

type ReceiveQuotaDb = Pick<Prisma.TransactionClient, 'shunMasterRound' | 'shunDefenseReceipt' | 'shunExclusiveChallenge'>
type ChallengeHit = { targetId: string; status: string; targetDelta: number | null }
type CountMap = Map<string, number>

function add(counts: CountMap, id: string, count = 1) {
  counts.set(id, (counts.get(id) ?? 0) + count)
}

export function shunReceiveDayWindow(day: string) {
  const start = new Date(day + 'T00:00:00+08:00')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(start.getTime())) throw new Error('INVALID_SHUN_DAY')
  return { gte: start, lt: new Date(start.getTime() + 86_400_000) }
}

export function tallyChallengeReceiptSeats(ids: ReadonlySet<string>, rows: readonly ChallengeHit[]) {
  const actual: CountMap = new Map()
  const pending: CountMap = new Map()
  for (const row of rows) {
    if (!ids.has(row.targetId)) continue
    // Initiator losses are voluntary and do not consume incoming protection.
    if (row.status === 'WAITING') add(pending, row.targetId)
    else if ((row.status === 'SETTLED' || row.status === 'TIMED_OUT') && (row.targetDelta ?? 0) < 0) add(actual, row.targetId)
  }
  return { actual, pending }
}

export function shunReceiveQuotaUsed(counts: { actual: ReadonlyMap<string, number>; pending: ReadonlyMap<string, number> }, userId: string) {
  return (counts.actual.get(userId) ?? 0) + (counts.pending.get(userId) ?? 0)
}

/** Call from the existing settings-lock transaction for admissions. Read in batches
 * and count actual losses separately from seats reserved by unresolved challenges. */
export async function readShunDailyReceiveQuota(tx: ReceiveQuotaDb, day: string, userIds: readonly string[],
  options: { exclusive: boolean; reservations?: boolean; wholeDay?: boolean }) {
  const ids = [...new Set(userIds)]
  if (!ids.length) return { actual: new Map<string, number>(), pending: new Map<string, number>() }
  const scope = new Set(ids)
  // Whole-site admission has thousands of candidate IDs. Scan only the
  // applicable business day and intersect the result with the exact scope.
  // Small, authoritative per-account reads retain their indexed ID predicate.
  const takeScope = options.wholeDay ? {} : { victimId: { in: ids } }
  const defenseScope = options.wholeDay ? {} : { actorId: { in: ids } }
  const challengeScope = options.wholeDay ? {} : { targetId: { in: ids } }
  const [takes, defenses, challenges] = await Promise.all([
    tx.shunMasterRound.groupBy({ by: ['victimId'], where: { ...takeScope, day, amount: { gt: 0 } }, _count: { _all: true } }),
    options.exclusive ? tx.shunDefenseReceipt.groupBy({
      by: ['actorId'], where: { ...defenseScope, day, reflected: { gt: 0 } }, _count: { _all: true },
    }) : [],
    options.exclusive ? tx.shunExclusiveChallenge.findMany({
      where: { day, ...challengeScope, OR: [
        ...(options.reservations === false ? [] : [{ status: 'WAITING' as const }]),
        { status: { in: ['SETTLED', 'TIMED_OUT'] }, targetDelta: { lt: 0 } },
      ] },
      select: { targetId: true, status: true, targetDelta: true },
    }) : [],
  ])
  const counts = tallyChallengeReceiptSeats(scope, challenges)
  for (const row of takes) if (scope.has(row.victimId)) add(counts.actual, row.victimId, row._count._all)
  // REVENGE effects are durable history, but are not incoming quota debits.
  for (const row of defenses) if (scope.has(row.actorId)) add(counts.actual, row.actorId, row._count._all)
  return counts
}

/** Full candidate-pool admission only, while the existing settings lock is
 * held. The daily round index and unique (roundId, code) effect key give the
 * exact old normal/target buckets without a huge IN-list or duplicate reads. */
export async function readShunOrdinaryDayQuota(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, day: string, userIds: readonly string[]) {
  const normal = new Map<string, number>()
  const targetUsed = new Set<string>()
  const scope = new Set(userIds)
  if (!scope.size) return { normal, targetUsed }
  const rows = await tx.$queryRaw<Array<{ victimId: string; normal: bigint; target: bigint }>>`
    SELECT r.victimId, COUNT(*) - COUNT(e.roundId) AS normal, COUNT(e.roundId) AS target
    FROM ShunMasterRound r
    LEFT JOIN ShunItemRoundEffect e ON e.roundId = r.id AND e.code = 'TARGET_FRIEND'
    WHERE r.day = ${day}
    GROUP BY r.victimId`
  for (const row of rows) {
    if (!scope.has(row.victimId)) continue
    if (Number(row.normal) > 0) normal.set(row.victimId, Number(row.normal))
    if (Number(row.target) > 0) targetUsed.add(row.victimId)
  }
  return { normal, targetUsed }
}
