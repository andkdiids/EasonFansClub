import type { PrismaClient } from '@prisma/client'

type AuditDb = Pick<PrismaClient, 'shunItemEntry' | 'pointLog'>
const size = 50
export async function auditShunRevengeDay(db: AuditDb, day: string, after: string | null) {
  const entries = await db.shunItemEntry.findMany({
    where: { day, code: 'REVENGE', type: 'USED', ...(after ? { id: { gt: after } } : {}) },
    orderBy: { id: 'asc' }, take: size + 1,
    select: {
      id: true, userId: true, requestKey: true, availableDelta: true, pendingDelta: true,
      roundEffect: { select: { code: true, roundId: true, amount: true, round: { select: { actorId: true, victimId: true } } } },
    },
  })
  const page = entries.slice(0, size)
  const required = page.flatMap(row => {
    const effect = row.roundEffect
    if (!effect || effect.amount <= 0) return []
    const prefix = 'shun:' + effect.roundId + ':revenge:take:'
    return [prefix + effect.round.actorId, prefix + effect.round.victimId]
  })
  const receipts = required.length ? await db.pointLog.findMany({
    where: { businessKey: { in: required } }, select: { businessKey: true, userId: true, points: true, action: true },
  }) : []
  const byKey = new Map(receipts.map(row => [row.businessKey, row]))
  let verified = 0, missingOrInvalidEffect = 0, itemMismatch = 0, feeMismatch = 0
  for (const row of page) {
    if (row.availableDelta !== -1 || row.pendingDelta !== 0) itemMismatch++
    const effect = row.roundEffect
    if (!effect || effect.code !== 'REVENGE' || row.requestKey !== 'revenge:' + effect.roundId ||
        row.userId !== effect.round.victimId || effect.round.actorId === row.userId || effect.amount < 1 || effect.amount > 3) {
      missingOrInvalidEffect++
      continue
    }
    const prefix = 'shun:' + effect.roundId + ':revenge:take:'
    const debit = byKey.get(prefix + effect.round.actorId)
    const credit = byKey.get(prefix + effect.round.victimId)
    if (debit?.action !== 'SHUN_STEAL' || credit?.action !== 'SHUN_STEAL' ||
        debit.userId !== effect.round.actorId || credit.userId !== row.userId ||
        debit.points !== -effect.amount || credit.points !== effect.amount) {
      feeMismatch++
    } else if (row.availableDelta === -1 && row.pendingDelta === 0) verified++
  }
  return { day, scanned: page.length, verified, missingOrInvalidEffect, itemMismatch, feeMismatch,
    next: entries.length > size ? page.at(-1)?.id || null : null }
}
