import type { Prisma } from '@prisma/client'

export class DraftVideoUnavailable extends Error {}

export async function retainAddedDraftVideos(tx: Prisma.TransactionClient, ownerId: string,
  incoming: string[] | undefined, prior: readonly string[] = [], now = new Date()) {
  if (!incoming?.length) return
  const added = incoming.filter(id => !prior.includes(id))
  if (!added.length) return
  const retainedUntil = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1_000)
  const { count } = await tx.webPostVideoAsset.updateMany({
    where: {
      id: { in: added }, ownerId, state: 'READY', consumedByPostId: null,
      expiresAt: { gt: now }, videoKey: { not: null }, coverKey: { not: null },
    },
    data: { expiresAt: retainedUntil },
  })
  if (count !== added.length) throw new DraftVideoUnavailable()
}
