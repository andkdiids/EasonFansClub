import type {Prisma} from '@prisma/client'
import {checkSubmission, VideoPolicyError, type Policy} from './web-post-video-policy'

const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const absoluteCountLimit = 3

export function parseRequestedWebPostVideoIds(raw: unknown): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > absoluteCountLimit
      || !raw.every(value => typeof value === 'string' && id.test(value))
      || new Set(raw).size !== raw.length) throw new Error('invalid_web_post_video_ids')
  return raw
}

/** Must be called inside the transaction that creates the post. Media references
 * never contain COS keys; the inline image row is a static preview for old clients. */
export async function claimPostVideosForNewPost(tx: Prisma.TransactionClient, ownerId: string, postId: string,
  requested: readonly string[], policy: Policy, startingOrder: number, now = new Date()) {
  if (!requested.length) return
  const state = {ownerId, state: 'READY', expiresAt: {gt: now}, consumedByPostId: null}
  const rows = await tx.webPostVideoAsset.findMany({where: {...state, id: {in: [...requested]}},
    select: {id: true, ownerId: true, consumedByPostId: true, durationMs: true, width: true, height: true,
      frameRate: true, outputBytes: true, videoKey: true, coverKey: true}})
  const byId = new Map(rows.map(row => [row.id, row]))
  const checked = new Map(rows.map(row => [row.id, {ownerId: row.ownerId, state: 'READY' as const,
    consumedByPostId: row.consumedByPostId,
    measured: {durationMs: row.durationMs ?? 0, width: row.width ?? 0, height: row.height ?? 0,
      frameRate: row.frameRate ?? 0, bytes: row.outputBytes ?? 0}}]))
  checkSubmission(ownerId, postId, requested, new Set(), checked, policy)
  if (rows.some(row => !row.videoKey || !row.coverKey)) throw new VideoPolicyError('unavailable_asset')
  const {count} = await tx.webPostVideoAsset.updateMany({
    where: {...state, id: {in: [...requested]}},
    data: {consumedByPostId: postId},
  })
  if (count !== requested.length) throw new Error('unavailable_web_post_video')
  await tx.postMedia.createMany({data: requested.map((asset, index) => {
    const row = byId.get(asset)!
    const cover = '/api/media/post-video/' + asset + '/cover'
    return {postId, type: 'IMAGE', url: cover, thumbnail: cover, width: row.width,
      height: row.height, sortOrder: startingOrder + index}
  })})
}
