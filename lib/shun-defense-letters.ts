import { prisma } from '@/lib/prisma'
import { isShunPackRuntimeReady } from './shun-pack-runtime'

const pageSize = 12
const validCursor = /^[a-z0-9]{20,36}$/

export async function listShunDefenseLetters(actorId: string, cursor?: string) {
  if (!isShunPackRuntimeReady()) return null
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
    select: { id: true, reflected: true, createdAt: true },
  })
  const letters = rows.slice(0, pageSize)
  return { letters, nextCursor: rows.length > pageSize ? letters.at(-1)!.id : null }
}

export async function readShunDefenseLetter(userId: string, id: string) {
  if (!isShunPackRuntimeReady() || !validCursor.test(id)) return null
  const row = await prisma.shunDefenseReceipt.findFirst({
    where: { id, OR: [{ actorId: userId }, { targetId: userId }] },
    select: { id: true, actorId: true, reflected: true, createdAt: true },
  })
  if (!row) return null
  const { actorId, ...letter } = row
  return { ...letter, seat: actorId === userId ? 'actor' : 'target' }
}
