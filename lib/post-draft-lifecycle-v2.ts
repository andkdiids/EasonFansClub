import type { Prisma } from '@prisma/client'
import { lockComposerOwner } from './post-composer-lifecycle'

export const draftLifecycleEnabled = () => process.env.POST_DRAFT_LIFECYCLE_V2 === '1'

// Once an owner consents (or has a historical V2 row), do not reopen the legacy
// singleton, even during a rollback to paused writes. Caller locks owner for mutations.
export async function draftLifecycleOwnerEnrolled(db: Pick<Prisma.TransactionClient,'postDraftLifecycleEnrollment'|'postDraftLifecycle'>, userId:string) {
  return Boolean(await db.postDraftLifecycleEnrollment.findUnique({where:{userId},select:{userId:true}})
    || await db.postDraftLifecycle.findFirst({where:{userId},select:{id:true}}))
}
export type DraftIdentity = { id: string; version: number }
export const draftLifecycleId = /^[a-z0-9-]{16,64}$/
export const DRAFT_BATCH_MAX = 50

export class DraftLifecycleConflict extends Error {
  constructor(public readonly code: 'DRAFT_CONFLICT' | 'DRAFT_GONE' | 'DRAFT_PROCESSING' | 'DRAFT_MEDIA_UNAVAILABLE' | 'DRAFT_LIFECYCLE_UPGRADE_REQUIRED' | 'DRAFT_LIFECYCLE_DISABLED' = 'DRAFT_CONFLICT') {
    super(code)
  }
}

export async function checkPublishDraft(tx: Prisma.TransactionClient, userId: string, draft: DraftIdentity, postId: string) {
  await lockComposerOwner(tx, userId)
  const row = await tx.postDraftLifecycle.findFirst({where: {id: draft.id, userId}})
  if (!row) throw new DraftLifecycleConflict('DRAFT_GONE')
  if (row.postId === postId && (row.state === 'PUBLISHED' || row.state === 'SUBMITTING')) return 'replay'
  if (row.state === 'DELETED' || row.state === 'PUBLISHED') throw new DraftLifecycleConflict('DRAFT_GONE')
  if (row.state === 'SUBMITTING') throw new DraftLifecycleConflict('DRAFT_PROCESSING')
  if (row.state !== 'ACTIVE' || row.version !== draft.version) throw new DraftLifecycleConflict()
  return 'allowed'
}

export async function commitDraftPublication(tx: Prisma.TransactionClient, userId: string, draft: DraftIdentity, postId: string, processing: boolean) {
  const result = await tx.postDraftLifecycle.updateMany({
    where: {id: draft.id, userId, version: draft.version, state: 'ACTIVE'},
    data: {postId, state: processing ? 'SUBMITTING' : 'PUBLISHED', version: {increment: 1},
      ...(!processing ? {payload: '{}'} : {})},
  })
  if (result.count !== 1) throw new DraftLifecycleConflict()
}

// Caller must lock the owner before locking the video intent, just as POST does.
export async function settleSubmittedDraft(tx: Prisma.TransactionClient, userId: string, postId: string, ready: boolean) {
  await tx.postDraftLifecycle.updateMany({
    where: {userId, postId, state: 'SUBMITTING'},
    data: {state: ready ? 'PUBLISHED' : 'ACTIVE', version: {increment: 1},
      ...(ready ? {payload: '{}'} : {postId: null})},
  })
}

export async function activeLifecycleDraftReferencesMedia(tx: Prisma.TransactionClient, userId: string, kind: 'live' | 'video', identity: string) {
  const path = kind === 'live' ? '$.imageUrls' : '$.videoAssetIds'
  const rows = await tx.$queryRaw<Array<{id:string}>>`
    SELECT id FROM PostDraftLifecycle
    WHERE userId = ${userId} AND state IN ('ACTIVE','SUBMITTING')
      AND JSON_CONTAINS(JSON_EXTRACT(payload, ${path}), JSON_QUOTE(${identity})) = 1
    LIMIT 1
  `
  return rows.length === 1
}