import { settledShunOpponentId, shunOpponentNicknames } from './shun-settled-opponent'
import { prisma } from '@/lib/prisma'
import { effectiveShunChallengeDeadline } from './shun-challenge-state'
import { canServiceExistingShunPack } from './shun-pack-service-attestation'

const pageSize = 12
const idPattern = /^[a-z0-9]{20,36}$/

export async function listMyShunChallenges(userId: string, cursor?: string) {
  if (!canServiceExistingShunPack() || (cursor && !idPattern.test(cursor))) return null
  const anchor = cursor ? await prisma.shunExclusiveChallenge.findFirst({
    where: { id: cursor, OR: [{ actorId: userId }, { targetId: userId }] },
    select: { id: true, createdAt: true },
  }) : null
  if (cursor && !anchor) return null
  const seek = anchor ? { OR: [
    { createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } },
  ] } : {}
  const select = { id: true, kind: true, status: true, actorDelta: true, targetDelta: true,
    actorId: true, targetId: true, createdAt: true, expiresAt: true, settledAt: true, attemptRefunded: true } as const
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const [asActor, asTarget] = await Promise.all([
    prisma.shunExclusiveChallenge.findMany({ where: { actorId: userId, ...seek }, take: pageSize + 1, select, orderBy }),
    prisma.shunExclusiveChallenge.findMany({ where: { targetId: userId, ...seek }, take: pageSize + 1, select, orderBy }),
  ])
  const rows = [...asActor, ...asTarget].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  const page = rows.slice(0, pageSize)
  const people = await shunOpponentNicknames(prisma, page.map(row => settledShunOpponentId(row, userId)))
  const challenges = page.map(({ actorId, targetId, actorDelta, targetDelta, ...row }) => {
    const seat = actorId === userId ? 'actor' : 'target'
    const opponentNickname = people.get(settledShunOpponentId({ ...row, actorId, targetId }, userId) ?? '')
    return { ...row, ...(opponentNickname ? { opponentNickname } : {}), expiresAt: row.status === 'WAITING' ? effectiveShunChallengeDeadline(row.createdAt, row.expiresAt) : row.expiresAt, seat, ownDelta: row.status === 'WAITING' ? null : seat === 'actor' ? actorDelta : targetDelta }
  })
  return { challenges, serverNow: Date.now(), nextCursor: rows.length > pageSize ? challenges.at(-1)!.id : null }
}
