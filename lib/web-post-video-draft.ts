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
      id: { in: added }, ownerId, consumedByPostId: null,
      expiresAt: { gt: now },
      OR: [
        {state: 'READY', videoKey: {not: null}, coverKey: {not: null}},
        // These states are reached only after COS has durably completed and verified the raw object.
        {state: {in: ['QUEUED', 'PROCESSING']}, uploadId: {not: null}},
      ],
    },
    data: { expiresAt: retainedUntil },
  })
  if (count !== added.length) throw new DraftVideoUnavailable()
}
