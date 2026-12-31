import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildVideoPartPermit } from './web-post-video-part-permit'
import { createVideoPartPlan, getVideoPartSize, validateVideoStorageParts, type ListedVideoPart } from './web-post-video-parts'
import { checkUploadReservation, type Policy } from './web-post-video-policy'

const MAX_ATTEMPTS = 4
const LEASE_MS = 15 * 60_000
const UPLOAD_WINDOW_MS = 2 * 60 * 60_000
const ACTIVE_RESERVATION_STATES = ['INITIALIZING', 'UPLOADING', 'FINALIZING', 'QUEUED', 'PROCESSING']
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const advancing = (d: Date, delta: number) => new Date(d.getTime() + delta)

/** Caller holds the owner row lock. A failed, already-submitted asset is retained for
 * its post's replacement/retry flow, not a live upload. The cleanup worker explicitly
 * cannot remove consumed assets, including ones belonging to deleted posts. Counting
 * them here would permanently exhaust both the slots and bytes of affected owners.
 * Unconsumed cleanup remains charged until provider cleanup succeeds. */
export async function assertWebPostVideoUploadCapacity(tx: Prisma.TransactionClient, ownerId: string, bytes: number, policy: Policy) {
  const quota = await tx.webPostVideoAsset.aggregate({
    where: {ownerId, OR: [
      {state: {in: ACTIVE_RESERVATION_STATES}},
      {state: {in: ['CLEANUP', 'READY']}, consumedByPostId: null},
    ]},
    _count: {_all: true}, _sum: {reservedBytes: true},
  })
  checkUploadReservation(bytes, quota._count._all, quota._sum.reservedBytes ?? 0, policy)
}

export async function reserveWebPostVideo(ownerId: string, input: { requestId: string; bytes: number }, policy: Policy, now = new Date()) {
  if (!policy.enabled || !REQUEST_ID.test(input.requestId) || input.bytes > 2_147_483_647) throw new Error('invalid_video_upload')
  const requestId = input.requestId.toLowerCase()
  const plan = createVideoPartPlan(input.bytes, policy.maxBytes)
  return prisma.$transaction(async tx => {
    const owner = await tx.$queryRaw<{id: string}[]>(Prisma.sql`SELECT id FROM \`User\` WHERE id = ${ownerId} FOR UPDATE`)
    if (owner.length !== 1) throw new Error('video_owner_missing')
    const existing = await tx.webPostVideoAsset.findUnique({where: {ownerId_requestId: {ownerId, requestId}}})
    if (existing) {
      if (existing.reservedBytes !== input.bytes) throw new Error('video_request_conflict')
      return existing
    }
    await assertWebPostVideoUploadCapacity(tx, ownerId, input.bytes, policy)
    const id = randomUUID()
    return tx.webPostVideoAsset.create({data: {
      id, ownerId, requestId, state: 'INITIALIZING', rawKey: 'web-post-video/raw/' + id,
      reservedBytes: plan.declaredBytes, partBytes: plan.partBytes, partCount: plan.partCount,
      nextAttemptAt: now, expiresAt: advancing(now, UPLOAD_WINDOW_MS),
    }})
  }, {isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted})
}

export async function claimWebPostVideo(now = new Date(), onlyOwnerId?: string) {
  const owner = onlyOwnerId === undefined ? {} : {ownerId:onlyOwnerId}
  const [queued, overdue] = await Promise.all([
    prisma.webPostVideoAsset.findFirst({where: {...owner,state: 'QUEUED', nextAttemptAt: {lte: now}, attempts: {lt: MAX_ATTEMPTS}}, orderBy: [{nextAttemptAt: 'asc'}, {id: 'asc'}], select: {id: true, nextAttemptAt: true}}),
    prisma.webPostVideoAsset.findFirst({where: {...owner,state: 'PROCESSING', leaseUntil: {lte: now}, attempts: {lt: MAX_ATTEMPTS}}, orderBy: [{leaseUntil: 'asc'}, {id: 'asc'}], select: {id: true, leaseUntil: true}}),
  ])
  const selected = !queued ? overdue : overdue?.leaseUntil && overdue.leaseUntil < queued.nextAttemptAt ? overdue : queued
  if (!selected) return null
  const leaseToken = randomUUID()
  const result = await prisma.webPostVideoAsset.updateMany({
    where: {...owner,id: selected.id, attempts: {lt: MAX_ATTEMPTS}, OR: [
      {state: 'QUEUED', nextAttemptAt: {lte: now}},
      {state: 'PROCESSING', leaseUntil: {lte: now}},
    ]},
    data: {state: 'PROCESSING', leaseToken, leaseUntil: advancing(now, LEASE_MS), attempts: {increment: 1}},
  })
  if (result.count !== 1) return null
  return prisma.webPostVideoAsset.findFirst({where: {id: selected.id, state: 'PROCESSING', leaseToken}})
}

type Finished = { videoKey: string; coverKey: string; durationMs: number; width: number; height: number; frameRate: number; outputBytes: number }

/** Each processing attempt writes fresh immutable keys containing its token. Never overwrite another attempt. */
export async function finishWebPostVideo(id: string, leaseToken: string, result: Finished, now = new Date(), keepOriginal = false) {
  const prefix = 'web-post-video/ready/' + id + '/' + leaseToken + '/'
  if (!REQUEST_ID.test(id) || !REQUEST_ID.test(leaseToken) || result.videoKey !== prefix + 'video.mp4' || (result.coverKey !== prefix + 'cover.jpg' && result.coverKey !== prefix + 'cover.webp')) throw new Error('invalid_video_output_keys')
  const {count} = await prisma.webPostVideoAsset.updateMany({
    where: {id, state: 'PROCESSING', leaseToken, leaseUntil: {gt: now}},
    data: {...result, state: 'READY', leaseToken: null, leaseUntil: null, failureCode: null,
      ...keepOriginal ? {uploadId: null, nextAttemptAt: new Date('9998-01-01T00:00:00.000Z')}
        : {nextAttemptAt: advancing(now, 60 * 60_000)}},
  })
  return count === 1
}

/** A setting switch during a claim is not a failed decode. Release that exact
 * lease and do not exhaust the user's processing retries while disabled. */
export async function deferDisabledWebPostVideo(id: string, leaseToken: string, attempt: number, now = new Date()) {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > MAX_ATTEMPTS) throw new Error('invalid_video_attempt')
  const {count} = await prisma.webPostVideoAsset.updateMany({
    where: {id, state:'PROCESSING', attempts:attempt, leaseToken, leaseUntil:{gt:now}},
    data: {state:'QUEUED', leaseToken:null, leaseUntil:null, attempts:{decrement:1}, nextAttemptAt:advancing(now,60_000)},
  })
  return count === 1
}

export async function retryWebPostVideo(id: string, leaseToken: string, attempt: number, now = new Date()) {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > MAX_ATTEMPTS) throw new Error('invalid_video_attempt')
  const retry = attempt < MAX_ATTEMPTS
  const {count} = await prisma.webPostVideoAsset.updateMany({
    where: {id, state: 'PROCESSING', attempts: attempt, leaseToken, leaseUntil: {gt: now}},
    data: {
      state: retry ? 'QUEUED' : 'CLEANUP', leaseToken: null, leaseUntil: null,
      nextAttemptAt: retry ? advancing(now, 30_000 * (2 ** (attempt - 1))) : now,
      failureCode: 'PROCESSING_FAILED',
    },
  })
  return count === 1
}

/** Worker selects a bounded page before calling this; actual provider cleanup is separate. */
export async function reapExhaustedWebPostVideo(id: string, now = new Date()) {
  const {count} = await prisma.webPostVideoAsset.updateMany({
    where: {id, state: 'PROCESSING', attempts: {gte: MAX_ATTEMPTS}, leaseUntil: {lte: now}},
    data: {state: 'CLEANUP', nextAttemptAt: now, leaseToken: null, leaseUntil: null, failureCode: 'PROCESSING_FAILED'},
  })
  return count === 1
}

type CompleteStorage = {
  listParts: (rawKey: string, uploadId: string) => Promise<readonly ListedVideoPart[]>;
  complete: (rawKey: string, uploadId: string, parts: ReturnType<typeof validateVideoStorageParts>) => Promise<void>;
  verifiedSize: (rawKey: string) => Promise<number | null>;
}
type TrimSelection = { startMs: number; endMs: number } | null

function verifyRequestedCut(trim: TrimSelection, policy: Policy) {
  if (!trim) return
  if (!Number.isSafeInteger(trim.startMs) || !Number.isSafeInteger(trim.endMs) || trim.startMs < 0 || trim.endMs <= trim.startMs
      || trim.endMs > 2_147_483_647 || (policy.maxDurationSeconds !== null && trim.endMs - trim.startMs > policy.maxDurationSeconds * 1_000)) {
    throw new Error('invalid_video_trim')
  }
}

/** CAS freezes the trim and yields one storage completion request; incomplete listings cannot queue processing.
 * A storage timeout leaves a recoverable finalizing intent, which must be replayed only with the same cut. */
export async function completeOwnedVideoUpload(id: string, ownerId: string, trim: TrimSelection, policy: Policy, storage: CompleteStorage, now = new Date(), coverTimeMs: number | null = null) {
  if (!policy.enabled || !REQUEST_ID.test(id)) throw new Error('video_unavailable')
  verifyRequestedCut(trim, policy)
  if (coverTimeMs !== null && (!Number.isSafeInteger(coverTimeMs) || coverTimeMs < 0 || coverTimeMs > 2_147_483_647
      || (trim && coverTimeMs >= trim.endMs - trim.startMs)
      || (policy.maxDurationSeconds !== null && coverTimeMs >= policy.maxDurationSeconds * 1000))) throw new Error('invalid_video_cover_selection')
  const original = await prisma.webPostVideoAsset.findFirst({where: {id, ownerId}})
  if (!original || original.reservedBytes > policy.maxBytes) throw new Error('video_unavailable')
  const fields = {trimStartMs: trim?.startMs ?? null, trimEndMs: trim?.endMs ?? null, coverTimeMs}
  if (['FINALIZING', 'QUEUED', 'PROCESSING', 'READY'].includes(original.state)
      && (original.trimStartMs !== fields.trimStartMs || original.trimEndMs !== fields.trimEndMs || original.coverTimeMs !== fields.coverTimeMs)) throw new Error('video_request_conflict')
  if (['QUEUED', 'PROCESSING', 'READY'].includes(original.state)) return original.state
  if (!original.uploadId) throw new Error('video_unavailable')
  const leaseToken = randomUUID()
  const isRecovery = original.state === 'FINALIZING'
  const {count} = await prisma.webPostVideoAsset.updateMany({
    where: {id, ownerId, uploadId: original.uploadId, ...(isRecovery
      ? {state: 'FINALIZING', leaseUntil: {lte: now}, ...fields}
      : {state: 'UPLOADING', expiresAt: {gt: now}})},
    data: {...fields, state: 'FINALIZING', leaseUntil: advancing(now, 5 * 60_000), leaseToken},
  })
  if (count !== 1) throw new Error('video_not_ready_to_complete')
  const where = {id, ownerId, state: 'FINALIZING', leaseToken}
  let size = isRecovery ? await storage.verifiedSize(original.rawKey) : null
  if (size === null) {
    const listed = await storage.listParts(original.rawKey, original.uploadId)
    let parts
    try {
      parts = validateVideoStorageParts({declaredBytes: original.reservedBytes, partBytes: original.partBytes, partCount: original.partCount}, listed)
    } catch (error) {
      await prisma.webPostVideoAsset.updateMany({where, data: {state: 'UPLOADING', leaseToken: null, leaseUntil: null}})
      throw error
    }
    await storage.complete(original.rawKey, original.uploadId, parts)
    size = await storage.verifiedSize(original.rawKey)
  }
  if (size !== original.reservedBytes) throw new Error('video_storage_size_mismatch')
  const queued = await prisma.webPostVideoAsset.updateMany({
    where: {...where, leaseUntil: {gt: new Date()}}, data: {state: 'QUEUED', nextAttemptAt: new Date(), leaseToken: null, leaseUntil: null},
  })
  if (queued.count !== 1) throw new Error('video_finalize_lease_lost')
  return 'QUEUED'
}

type UploadPartSigner = Parameters<typeof buildVideoPartPermit>[4]
type InitializeStorage = {
  initializePrivate: (key: string) => Promise<string>;
  abort: (key: string, uploadId: string) => Promise<void>;
}

export async function initializeOwnedVideoUpload(id: string, ownerId: string, storage: InitializeStorage, now = new Date()) {
  if (!REQUEST_ID.test(id)) throw new Error('video_unavailable')
  const item = await prisma.webPostVideoAsset.findFirst({where: {id, ownerId, expiresAt: {gt: now}}})
  if (!item) throw new Error('video_unavailable')
  if (item.state === 'UPLOADING' && item.uploadId) return item
  const leaseToken = randomUUID()
  const leasePredicate = {id, ownerId, state: 'INITIALIZING'}
  const claim = await prisma.webPostVideoAsset.updateMany({
    where: {...leasePredicate, expiresAt: {gt: now}, OR: [{leaseUntil: null}, {leaseUntil: {lte: now}}]},
    data: {leaseToken, leaseUntil: advancing(now, 2 * 60_000)},
  })
  if (claim.count !== 1) throw new Error('video_initializing')
  const uploadId = await storage.initializePrivate(item.rawKey)
  if (!uploadId || uploadId.length > 512) throw new Error('video_upload_id_invalid')
  const attached = await prisma.webPostVideoAsset.updateMany({
    where: {...leasePredicate, leaseToken, expiresAt: {gt: new Date()}},
    data: {state: 'UPLOADING', uploadId, leaseToken: null, leaseUntil: null},
  })
  if (attached.count !== 1) {
    await storage.abort(item.rawKey, uploadId)
    throw new Error('video_initialization_lease_lost')
  }
  return {...item, state: 'UPLOADING', uploadId}
}

async function findOwnedUploadForResuming(id: string, ownerId: string, policy: Policy, now: Date) {
  if (!policy.enabled || !REQUEST_ID.test(id)) throw new Error('video_unavailable')
  const item = await prisma.webPostVideoAsset.findFirst({
    where: {id, ownerId, state: 'UPLOADING', expiresAt: {gt: now}},
    select: {rawKey: true, expiresAt: true, uploadId: true, reservedBytes: true, partBytes: true, partCount: true},
  })
  if (!item?.uploadId || item.reservedBytes > policy.maxBytes) throw new Error('video_unavailable')
  return {...item, uploadId: item.uploadId}
}

export async function permitOwnedVideoParts(id: string, ownerId: string, numbers: number[], policy: Policy,
  location: Parameters<typeof buildVideoPartPermit>[0], sign: UploadPartSigner, now = new Date()) {
  if (numbers.length < 1 || numbers.length > 4 || new Set(numbers).size !== numbers.length) throw new Error('invalid_video_part_number')
  const item = await findOwnedUploadForResuming(id, ownerId, policy, now)
  const upload = {
    state: 'UPLOADING' as const, objectKey: item.rawKey, uploadId: item.uploadId, expiresAtMs: item.expiresAt.getTime(),
    plan: {declaredBytes: item.reservedBytes, partBytes: item.partBytes, partCount: item.partCount},
  }
  return Promise.all(numbers.map(async (number) => ({number, ...await buildVideoPartPermit(location, upload, number, now.getTime(), sign)})))
}

export async function listResumableVideoParts(id: string, ownerId: string, policy: Policy,
  storage: Pick<CompleteStorage, 'listParts'>, now = new Date()) {
  const item = await findOwnedUploadForResuming(id, ownerId, policy, now)
  const plan = {declaredBytes: item.reservedBytes, partBytes: item.partBytes, partCount: item.partCount}
  const sizes = new Map<number, number>()
  for (const part of await storage.listParts(item.rawKey, item.uploadId)) {
    if (!Number.isSafeInteger(part.partNumber) || part.partNumber < 1 || part.partNumber > plan.partCount
        || sizes.has(part.partNumber)) throw new Error('invalid_video_storage_part')
    sizes.set(part.partNumber, part.size)
  }
  return Array.from(sizes).filter(([number, bytes]) => bytes === getVideoPartSize(plan, number))
    .map(([number]) => number).sort((a, b) => a - b)
}

async function cancelVideoForOwner(db: Pick<Prisma.TransactionClient, 'webPostVideoAsset'>, id: string, ownerId: string, now: Date) {
  // Never race storage completion or revoke assets that entered processing or publication.
  // For an initializing reservation, preserve its lease: cleanup waits, and a late
  // initialization cannot attach its provider session to the cancelled state.
  const {count} = await db.webPostVideoAsset.updateMany({
    where: {id, ownerId, consumedByPostId: null, state: {in: ['UPLOADING', 'INITIALIZING']}},
    data: {state: 'CLEANUP', failureCode: 'UPLOAD_CANCELLED', nextAttemptAt: now},
  })
  if (count) return 'CLEANUP'
  const existing = await db.webPostVideoAsset.findFirst({
    where: {id, ownerId}, select: {state: true},
  })
  if (!existing) throw new Error('video_unavailable')
  // Cancel/repeat on an already failed or cleaned asset has nothing left to do.
  if (existing.state === 'CLEANUP' || existing.state === 'CLEANED') return existing.state
  throw new Error('video_cancel_conflict')
}

export async function cancelOwnedVideoUpload(id: string, ownerId: string, now = new Date()) {
  if (!REQUEST_ID.test(id)) throw new Error('video_unavailable')
  return cancelVideoForOwner(prisma, id, ownerId, now)
}

/** The response to reserve may have been lost (or arrive after removal). Use the
 * same owner/request lock as reserve; if no row exists, create an idempotent
 * no-storage cancellation receipt so a delayed reserve cannot create a session. */
export async function cancelOwnedVideoReservation(ownerId: string, input: {requestId: string; bytes: number}, policy: Policy, now = new Date()) {
  if (!policy.enabled || !REQUEST_ID.test(input.requestId) || input.bytes > 2_147_483_647) throw new Error('invalid_video_upload')
  const requestId = input.requestId.toLowerCase()
  const plan = createVideoPartPlan(input.bytes, policy.maxBytes)
  return prisma.$transaction(async tx => {
    const owner = await tx.$queryRaw<{id: string}[]>(Prisma.sql`SELECT id FROM \`User\` WHERE id = ${ownerId} FOR UPDATE`)
    if (owner.length !== 1) throw new Error('video_owner_missing')
    const existing = await tx.webPostVideoAsset.findUnique({where: {ownerId_requestId: {ownerId, requestId}}})
    if (existing) {
      if (existing.reservedBytes !== input.bytes) throw new Error('video_request_conflict')
      return cancelVideoForOwner(tx, existing.id, ownerId, now)
    }
    const id = randomUUID()
    await tx.webPostVideoAsset.create({data: {
      id, ownerId, requestId, state: 'CLEANED', rawKey: 'web-post-video/raw/' + id,
      reservedBytes: plan.declaredBytes, partBytes: plan.partBytes, partCount: plan.partCount,
      nextAttemptAt: now, expiresAt: now, failureCode: 'UPLOAD_CANCELLED',
    }})
    return 'CLEANED'
  }, {isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted})
}
