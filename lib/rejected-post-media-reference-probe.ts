import type { Prisma } from '@prisma/client'

export type RejectedPostMediaReferenceObservation =
  | { state: 'knownShared'; witness: 'another-post-live-photo' }
  | { state: 'unknown'; reason: 'not-an-attached-media' | 'incomplete-reference-coverage' }

const candidateId = /^[A-Za-z0-9_-]{1,191}$/

/**
 * Single, positive-only reference probe. No 'exclusive' result exists.
 * A negative indexed join cannot prove absence from unindexed URL/JSON
 * references, old clients, local drafts, non-post producers, or future writes.
 */
export async function inspectRejectedPostMediaReferences(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: { postId: string; postMediaId: string },
): Promise<RejectedPostMediaReferenceObservation> {
  if (!candidateId.test(input.postId) || !candidateId.test(input.postMediaId)) {
    return { state: 'unknown', reason: 'not-an-attached-media' }
  }
  const [row] = await db.$queryRaw<{ otherPostSharesLivePhoto: number | bigint | boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM PostMedia other
      WHERE other.livePhotoId = source.livePhotoId AND other.postId <> source.postId
    ) AS otherPostSharesLivePhoto
    FROM PostMedia source
    WHERE source.id = ${input.postMediaId} AND source.postId = ${input.postId}
  `
  if (!row) return { state: 'unknown', reason: 'not-an-attached-media' }
  if (Boolean(row.otherPostSharesLivePhoto)) return { state: 'knownShared', witness: 'another-post-live-photo' }
  return { state: 'unknown', reason: 'incomplete-reference-coverage' }
}
