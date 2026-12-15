import { shunOpponentNicknames } from './shun-settled-opponent'
import { prisma } from '@/lib/prisma'
import { canServiceExistingShunPack } from './shun-pack-service-attestation'

const pageSize = 12
const validCursor = /^[a-z0-9]{20,36}$/

export async function listShunDefenseLetters(actorId: string, cursor?: string) {
  if (!canServiceExistingShunPack()) return null
  if (cursor && !validCursor.test(cursor)) return null
  const anchor = cursor ? await prisma.shunDefenseReceipt.findFirst({
    where: { id: cursor, actorId }, select: { id: true, createdAt: true },
  }) : null
  if (cursor && !anchor) return null
  const rows = await prisma.shunDefenseReceipt.findMany({
    where: { actorId, ...(anchor ? { OR: [
      { createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } },
    ] } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: pageSize + 1,
    select: { id: true, targetId: true, reflected: true, createdAt: true },
  })
  const page = rows.slice(0, pageSize)
  const people = await shunOpponentNicknames(prisma, page.map(row => row.targetId))
  const letters = page.map(({ targetId, ...row }) => ({ ...row, opponentNickname: people.get(targetId) ?? null }))
  return { letters, nextCursor: rows.length > pageSize ? letters.at(-1)!.id : null }
}

export async function readShunDefenseLetter(userId: string, id: string) {
  if (!canServiceExistingShunPack() || !validCursor.test(id)) return null
  const row = await prisma.shunDefenseReceipt.findFirst({
    where: { id, OR: [{ actorId: userId }, { targetId: userId }] },
    select: { id: true, actorId: true, targetId: true, reflected: true, createdAt: true },
  })
  if (!row) return null
  const { actorId, targetId, ...letter } = row
  const seat = actorId === userId ? 'actor' : 'target'
  const opponentId = seat === 'actor' ? targetId : actorId
  const people = await shunOpponentNicknames(prisma, [opponentId])
  return { ...letter, seat, opponentNickname: people.get(opponentId) ?? null }
}
