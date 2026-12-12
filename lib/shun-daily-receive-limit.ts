import type { Prisma } from '@prisma/client'

export const SHUN_DAILY_RECEIVE_LIMIT = 7

type ReceiveQuotaDb = Pick<Prisma.TransactionClient, 'shunMasterRound' | 'shunItemRoundEffect' | 'shunDefenseReceipt' | 'shunExclusiveChallenge'>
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
  options: { itemEffects: boolean; exclusive: boolean; reservations?: boolean }) {
  const ids = [...new Set(userIds)]
  if (!ids.length) return { actual: new Map<string, number>(), pending: new Map<string, number>() }
  const settledAt = shunReceiveDayWindow(day)
  const [takes, revenges, defenses, challenges] = await Promise.all([
    tx.shunMasterRound.groupBy({ by: ['victimId'], where: { victimId: { in: ids }, day, amount: { gt: 0 } }, _count: { _all: true } }),
    options.itemEffects ? tx.shunItemRoundEffect.findMany({
      where: { code: 'REVENGE', entry: { day }, round: { actorId: { in: ids } }, amount: { gt: 0 } },
      select: { round: { select: { actorId: true } } },
    }) : [],
    options.exclusive ? tx.shunDefenseReceipt.groupBy({
      by: ['actorId'], where: { actorId: { in: ids }, day, reflected: { gt: 0 } }, _count: { _all: true },
    }) : [],
    options.exclusive ? tx.shunExclusiveChallenge.findMany({
      where: { targetId: { in: ids }, OR: [
        ...(options.reservations === false ? [] : [{ status: 'WAITING' as const }]),
        { settledAt, status: { in: ['SETTLED', 'TIMED_OUT'] }, targetDelta: { lt: 0 } },
      ] },
      select: { targetId: true, status: true, targetDelta: true },
    }) : [],
  ])
  const counts = tallyChallengeReceiptSeats(new Set(ids), challenges)
  for (const row of takes) add(counts.actual, row.victimId, row._count._all)
  for (const { round } of revenges) add(counts.actual, round.actorId)
  for (const row of defenses) add(counts.actual, row.actorId, row._count._all)
  return counts
}
