import type { Prisma } from '@prisma/client'

/** Order locks consistently: during publish and fresh draft writes, lock the
 * author first, then inspect the durable submission and exact draft. */
export async function lockComposerOwner(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`
}

export function composerDraftIdForPost(postId: string) {
  return 'cd' + postId.slice(2)
}

export async function finalizeComposerDraft(
  tx: Prisma.TransactionClient,
  userId: string,
  snapshot: { id: string; version: number; updatedAt?: Date } | null,
) {
  return snapshot ? tx.postDraft.deleteMany({ where: { userId, ...snapshot } }) : { count: 0 }
}

export async function isComposerSubmissionRecorded(tx: Prisma.TransactionClient, authorId: string, id: string) {
  return Boolean(await tx.post.findFirst({ where: { id, authorId }, select: { id: true } }))
}
