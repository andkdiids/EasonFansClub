import type { Prisma } from '@prisma/client'

type ChallengeSeats = { status: string; actorId: string; targetId: string }

export function settledShunOpponentId(row: ChallengeSeats, viewerId: string): string | null {
  if (row.status !== 'SETTLED' && row.status !== 'TIMED_OUT') return null
  if (viewerId === row.actorId) return row.targetId
  return viewerId === row.targetId ? row.actorId : null
}

export async function shunOpponentNicknames(db: Pick<Prisma.TransactionClient, 'user'>, ids: readonly (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (!unique.length) return new Map<string, string>()
  const people = await db.user.findMany({ where: { id: { in: unique }, status: 'ACTIVE', isDeleted: false }, select: { id: true, nickname: true } })
  return new Map(people.map(({ id, nickname }) => [id, nickname]))
}
