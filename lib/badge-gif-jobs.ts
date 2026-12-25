import { randomUUID } from 'node:crypto'
import { prisma } from './prisma'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from './gif-display-verification'

export const BADGE_GIF_JOB_MAX_ATTEMPTS = 3
export const BADGE_GIF_JOB_LEASE_MS = 90_000
const sha256 = /^[a-f0-9]{64}$/
const assetId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export const badgeGifSourceKey = (id: string) => 'badge-gif/raw/' + id + '/original.gif'
export const badgeGifPrivateDisplayKey = (id: string, token: string) => 'badge-gif/ready/' + id + '/' + token + '/display.gif'
export const badgeGifPosterKey = (id: string, token: string) => 'badges/motion-posters/' + id + '/' + token + '.webp'

type ReadyProof = {
  displayBytes: number; displaySha256: string; width: number; height: number; frameCount: number
  durationCs: number; rawRepeatCount: number | null; metBytesTarget: boolean
}

export async function reserveBadgeGifSource(uploaderId: string, bytes: number, targetBadgeId?: string) {
  if (!uploaderId || uploaderId.length > 191 || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 0x7fffffff) {
    throw new Error('BADGE_GIF_RESERVATION_INVALID')
  }
  const id = randomUUID()
  return prisma.badgeGifAsset.create({ data: { id, uploaderId, targetBadgeId, sourceBytes: bytes, sourceKey: badgeGifSourceKey(id) } })
}

export async function queueStoredBadgeGif(id: string, uploaderId: string, bytes: number, digest: string, now = new Date()) {
  if (!assetId.test(id) || !sha256.test(digest)) return false
  const queued = await prisma.badgeGifAsset.updateMany({
    where: { id, uploaderId, state: 'UPLOADING', sourceBytes: bytes, sourceKey: badgeGifSourceKey(id) },
    data: { state: 'QUEUED', sourceSha256: digest, nextAttemptAt: now },
  })
  return queued.count === 1
}

export async function failReservedBadgeGif(id: string, uploaderId: string) {
  await prisma.badgeGifAsset.updateMany({
    where: { id, uploaderId, state: 'UPLOADING' },
    data: { state: 'FAILED', failureCode: 'SOURCE_STORE_UNCONFIRMED' },
  })
}

export async function changeOwnedBadgeGifJob(id: string, uploaderId: string, action: 'retry' | 'cancel', targetBadgeId: string, now = new Date()) {
  if (!assetId.test(id)) return false
  const changed = await prisma.badgeGifAsset.updateMany({
    where: { id, uploaderId, targetBadgeId, sourceSha256: { not: null },
      state: action === 'retry' ? { in: ['FAILED', 'REJECTED', 'CANCELLED'] } : { in: ['QUEUED', 'PROCESSING'] } },
    data: action === 'retry' ? { state: 'QUEUED', attempts: 0, leaseUntil: null, leaseToken: null, failureCode: null, nextAttemptAt: now } :
      { state: 'CANCELLED', leaseUntil: null, leaseToken: null, failureCode: null },
  })
  return changed.count === 1
}

export async function claimBadgeGifJob(now = new Date()) {
  const eligible = { attempts: { lt: BADGE_GIF_JOB_MAX_ATTEMPTS }, sourceSha256: { not: null } }
  return prisma.$transaction(async tx => {
    const exhausted = await tx.badgeGifAsset.findFirst({
      where: { state: 'PROCESSING', attempts: { gte: BADGE_GIF_JOB_MAX_ATTEMPTS }, leaseUntil: { lte: now } },
      orderBy: [{ leaseUntil: 'asc' }, { id: 'asc' }],
      select: { id: true, leaseToken: true, attempts: true },
    })
    if (exhausted) await tx.badgeGifAsset.updateMany({
      where: { ...exhausted, state: 'PROCESSING', leaseUntil: { lte: now } },
      data: { state: 'FAILED', leaseUntil: null, leaseToken: null, failureCode: 'WORKER_LEASE_EXHAUSTED' },
    })
    const expired = await tx.badgeGifAsset.findFirst({
      where: { ...eligible, state: 'PROCESSING', leaseUntil: { lte: now } },
      orderBy: [{ leaseUntil: 'asc' }, { id: 'asc' }],
    })
    const row = expired ?? await tx.badgeGifAsset.findFirst({
      where: { ...eligible, state: 'QUEUED', nextAttemptAt: { lte: now } },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
    })
    if (!row) return null
    const leaseToken = randomUUID(), leaseUntil = new Date(now.getTime() + BADGE_GIF_JOB_LEASE_MS)
    const changed = await tx.badgeGifAsset.updateMany({
      where: { id: row.id, state: row.state, attempts: row.attempts, leaseToken: row.leaseToken,
        ...(row.state === 'PROCESSING' ? { leaseUntil: { lte: now } } : { nextAttemptAt: { lte: now } }) },
      data: { state: 'PROCESSING', leaseToken, leaseUntil, attempts: { increment: 1 }, failureCode: null },
    })
    return changed.count === 1 ? { ...row, state: 'PROCESSING' as const, leaseToken, leaseUntil, attempts: row.attempts + 1 } : null
  })
}

export async function renewBadgeGifLease(id: string, token: string, now = new Date()) {
  const updated = await prisma.badgeGifAsset.updateMany({
    where: { id, state: 'PROCESSING', leaseToken: token, leaseUntil: { gt: now } },
    data: { leaseUntil: new Date(now.getTime() + BADGE_GIF_JOB_LEASE_MS) },
  })
  return updated.count === 1
}

export async function markBadgeGifVerified(id: string, token: string, proof: ReadyProof, now = new Date()) {
  if (!assetId.test(id) || !assetId.test(token) || !sha256.test(proof.displaySha256) ||
      ![proof.displayBytes, proof.width, proof.height, proof.frameCount, proof.durationCs].every(Number.isSafeInteger) ||
      proof.displayBytes <= 0 || proof.displayBytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES ||
      proof.width <= 0 || proof.width > 65535 || proof.height <= 0 || proof.height > 65535 ||
      proof.frameCount < 2 || proof.durationCs < 0 || proof.durationCs > 0x7fffffff ||
      (proof.rawRepeatCount !== null && (!Number.isSafeInteger(proof.rawRepeatCount) || proof.rawRepeatCount < 0 || proof.rawRepeatCount > 65535))) {
    throw new Error('BADGE_GIF_PROOF_INVALID')
  }
  const changed = await prisma.badgeGifAsset.updateMany({
    where: { id, state: 'PROCESSING', leaseToken: token, leaseUntil: { gt: now }, sourceBytes: { gte: proof.displayBytes } },
    data: { state: 'READY', leaseToken: null, leaseUntil: null, ...proof, displayKey: badgeGifPrivateDisplayKey(id, token),
      posterKey: badgeGifPosterKey(id, token), verifiedAt: now },
  })
  return changed.count === 1
}

export async function finishBadgeGifJobFailure(id: string, token: string, attempts: number,
  reason: 'NO_ELIGIBLE_LOSSLESS_OUTPUT' | 'INVALID_SOURCE' | 'WORKER_TEMPORARY_ERROR', now = new Date()) {
  const retry = reason === 'WORKER_TEMPORARY_ERROR' && attempts < BADGE_GIF_JOB_MAX_ATTEMPTS
  const changed = await prisma.badgeGifAsset.updateMany({
    where: { id, state: 'PROCESSING', leaseToken: token, leaseUntil: { gt: now }, attempts },
    data: { state: retry ? 'QUEUED' : reason === 'WORKER_TEMPORARY_ERROR' ? 'FAILED' : 'REJECTED',
      failureCode: reason, leaseToken: null, leaseUntil: null,
      nextAttemptAt: new Date(now.getTime() + (retry ? 10_000 * 2 ** Math.max(0, attempts - 1) : 0)) },
  })
  return changed.count === 1
}

export async function closeAbandonedBadgeGifJob(now = new Date()) {
  const row = await prisma.badgeGifAsset.findFirst({
    where: { state: 'PROCESSING', attempts: { gte: BADGE_GIF_JOB_MAX_ATTEMPTS }, leaseUntil: { lte: now } },
    orderBy: [{ leaseUntil: 'asc' }, { id: 'asc' }], select: { id: true, leaseToken: true },
  })
  if (!row) return false
  const changed = await prisma.badgeGifAsset.updateMany({
    where: { id: row.id, state: 'PROCESSING', leaseToken: row.leaseToken, leaseUntil: { lte: now } },
    data: { state: 'FAILED', failureCode: 'LEASE_RETRIES_EXHAUSTED', leaseToken: null, leaseUntil: null },
  })
  return changed.count === 1
}

/** The detail derivative is optional and is only published for a public target. */
export async function canPublishBadgeGifDetailPoster(badgeId: string | null) {
  if (!badgeId) return false
  return Boolean(await prisma.badge.findFirst({ where: { id: badgeId, isEnabled: true, isActive: true, visibility: 'PUBLIC' }, select: { id: true } }))
}
