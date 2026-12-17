import type {Prisma} from '@prisma/client'
import type {ComposerMediaOrder} from './composer-media-order'
import {checkSubmission, VideoPolicyError, type Policy} from './web-post-video-policy'
import {isDurableVideoSource} from './web-post-video-submission-state'

const durableStates = ['QUEUED', 'PROCESSING', 'READY']
const selectAsset = {
  id: true, ownerId: true, consumedByPostId: true, state: true, reservedBytes: true,
  durationMs: true, width: true, height: true, frameRate: true, outputBytes: true, videoKey: true, coverKey: true,
} as const

type Asset = Prisma.WebPostVideoAssetGetPayload<{select: typeof selectAsset}>

function verifyReadyAssets(ownerId: string, postId: string, requested: readonly string[], rows: readonly Asset[], policy: Policy) {
  const ready = new Map(rows.filter(row => row.state === 'READY' && row.videoKey && row.coverKey).map(row => [row.id, {
    ownerId: row.ownerId, state: 'READY' as const, consumedByPostId: row.consumedByPostId,
    measured: {durationMs: row.durationMs ?? 0, bytes: row.outputBytes ?? 0, width: row.width ?? 0, height: row.height ?? 0, frameRate: row.frameRate ?? 0},
  }]))
  checkSubmission(ownerId, postId, requested, new Set(), ready, policy)
}

/** Caller creates the hidden Post in the same transaction, then invokes this before committing. */
export async function reserveSubmittedPostVideos(tx: Prisma.TransactionClient, input: {
  ownerId: string; postId: string; requested: readonly string[]; policy: Policy; requiresReview: boolean; topicNames: readonly string[]; now: Date; mediaOrder?: ComposerMediaOrder
}) {
  const {ownerId, postId, requested, policy, requiresReview, now} = input
  if (!policy.enabled) throw new VideoPolicyError('disabled')
  if (requested.length < 1 || requested.length > policy.maxCount || new Set(requested).size !== requested.length) {
    throw new VideoPolicyError('invalid_assets')
  }
  const where = {ownerId, consumedByPostId: null, expiresAt: {gt: now}, state: {in: durableStates},
    id: {in: [...requested]}, reservedBytes: {gt: 0, lte: policy.maxBytes}}
  const rows = await tx.webPostVideoAsset.findMany({where, select: selectAsset})
  if (rows.length !== requested.length || rows.some(row => !isDurableVideoSource(row.state))) {
    throw new VideoPolicyError('unavailable_asset')
  }
  verifyReadyAssets(ownerId, postId, rows.filter(row => row.state === 'READY').map(row => row.id), rows, policy)
  const {count} = await tx.webPostVideoAsset.updateMany({where, data: {consumedByPostId: postId}})
  if (count !== requested.length) throw new VideoPolicyError('unavailable_asset')
  return tx.webPostVideoSubmission.create({
    data: {postId, assetIds: [...requested], ...(input.mediaOrder ? {mediaOrder: input.mediaOrder} : {}), topicNames: [...input.topicNames], requiresReview, state: 'PROCESSING', nextCheckAt: now},
    select: {state: true},
  })
}

/** Called only by the durable transition transaction. Uses existing static PostMedia cover convention. */
export async function writeReadySubmittedVideoCovers(tx: Prisma.TransactionClient, input: {
  ownerId: string; postId: string; requested: readonly string[]; policy: Policy; startingOrder: number; positions?: readonly number[]
}) {
  const {ownerId, postId, requested, policy, startingOrder} = input
  const rows = await tx.webPostVideoAsset.findMany({
    where: {ownerId, consumedByPostId: postId, id: {in: [...requested]}, state: 'READY'}, select: selectAsset,
  })
  verifyReadyAssets(ownerId, postId, requested, rows, policy)
  const byId = new Map(rows.map(row => [row.id, row]))
  await tx.postMedia.createMany({data: requested.map((id, index) => {
    const row = byId.get(id)!
    const cover = '/api/media/post-video/' + id + '/cover'
    return {postId, type: 'IMAGE' as const, url: cover, thumbnail: cover,
      width: row.width, height: row.height, sortOrder: input.positions?.[index] ?? startingOrder + index}
  })})
}
