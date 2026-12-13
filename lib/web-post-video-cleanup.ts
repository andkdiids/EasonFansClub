import {randomUUID} from 'node:crypto'
import type {Prisma} from '@prisma/client'
import {prisma} from '@/lib/prisma'

type CleanupStorage = {
  abort(rawKey: string, uploadId: string): Promise<void>
  deleteRaw(rawKey: string): Promise<void>
  deleteRendition(outputKey: string): Promise<void>
}
const GRACE_MS = 30 * 60_000
const LEASE_MS = 5 * 60_000
const RETRY_MS = 30 * 60_000
// Keep cleared READY rows out of the indexed source-recovery time range.
const SOURCE_CLEANED_AT = new Date('9999-01-01T00:00:00.000Z')
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function cleanupOneWebPostVideo(storage: CleanupStorage, now = new Date()) {
  const graceBefore = new Date(now.getTime() - GRACE_MS)
  const leaseFree: Prisma.WebPostVideoAssetWhereInput = {OR: [{leaseUntil: null}, {leaseUntil: {lte: now}}]}
  const unclaimed = {consumedByPostId: null, AND: [leaseFree]}
  // Use queue/expiry/lease indexes. Pick one oldest due candidate across all three classes.
  const candidates = await Promise.all([
    prisma.webPostVideoAsset.findFirst({
      where: {...unclaimed, state: 'CLEANUP', nextAttemptAt: {lte: now}},
      orderBy: [{nextAttemptAt: 'asc'}, {id: 'asc'}], select: {id: true, nextAttemptAt: true},
    }).then(row => row && ({id: row.id, due: row.nextAttemptAt, kind: 'cleanup' as const})),
    prisma.webPostVideoAsset.findFirst({
      where: {...unclaimed, OR: [
        {state: 'READY', expiresAt: {lte: now}},
        {state: {in: ['INITIALIZING', 'UPLOADING', 'FINALIZING']}, expiresAt: {lte: graceBefore}},
      ]}, orderBy: [{expiresAt: 'asc'}, {id: 'asc'}], select: {id: true, expiresAt: true},
    }).then(row => row && ({id: row.id, due: row.expiresAt, kind: 'expiry' as const})),
    prisma.webPostVideoAsset.findFirst({
      where: {...unclaimed, state: 'PROCESSING', leaseUntil: {lte: graceBefore}, attempts: {gte: 4}},
      orderBy: [{leaseUntil: 'asc'}, {id: 'asc'}], select: {id: true, leaseUntil: true},
    }).then(row => row?.leaseUntil ? ({id: row.id, due: row.leaseUntil, kind: 'exhausted' as const}) : null),
  ])
  const candidate = candidates.filter(item => item !== null).sort((a,b) => a.due.getTime() - b.due.getTime())[0]
  if (!candidate) return cleanupProcessedSource(storage, now, leaseFree)
  const eligible: Prisma.WebPostVideoAssetWhereInput = candidate.kind === 'cleanup'
    ? {state: 'CLEANUP', nextAttemptAt: {lte: now}}
    : candidate.kind === 'expiry'
      ? {OR: [
        {state: 'READY', expiresAt: {lte: now}},
        {state: {in: ['INITIALIZING', 'UPLOADING', 'FINALIZING']}, expiresAt: {lte: graceBefore}},
      ]}
      : {state: 'PROCESSING', leaseUntil: {lte: graceBefore}, attempts: {gte: 4}}
  const leaseToken = randomUUID()
  // The CAS shares attachment's READY/expiry/consumed conditions. A saved draft
  // extends expiry; a published attachment sets consumedByPostId. Both win or
  // lose before this worker is allowed to touch any objects.
  const claimed = await prisma.webPostVideoAsset.updateMany({
    where: {...unclaimed, ...eligible, id: candidate.id},
    data: {state: 'CLEANUP', leaseToken, leaseUntil: new Date(now.getTime() + LEASE_MS)},
  })
  if (!claimed.count) return 'idle'
  const owned = {id: candidate.id, state: 'CLEANUP', consumedByPostId: null, leaseToken}
  const row = await prisma.webPostVideoAsset.findFirst({
    where: owned, select: {rawKey: true, uploadId: true, videoKey: true, coverKey: true},
  })
  if (!row) return 'idle'
  try {
    if (!ID.test(candidate.id) || row.rawKey !== 'web-post-video/raw/' + candidate.id) throw new Error('unexpected_video_raw_key')
    const prefix = 'web-post-video/ready/' + candidate.id + '/'
    for (const [key, name] of [[row.videoKey, 'video.mp4'], [row.coverKey, 'cover.jpg']] as const) {
      if (key && (!key.startsWith(prefix) || !key.endsWith('/' + name)
        || !ID.test(key.slice(prefix.length, -(name.length + 1))))) throw new Error('unexpected_video_rendition')
    }
    if (row.uploadId) await storage.abort(row.rawKey, row.uploadId)
    await storage.deleteRaw(row.rawKey)
    if (row.videoKey) await storage.deleteRendition(row.videoKey)
    if (row.coverKey) await storage.deleteRendition(row.coverKey)
  } catch {
    await prisma.webPostVideoAsset.updateMany({
      where: owned, data: {nextAttemptAt: new Date(now.getTime() + RETRY_MS), leaseToken: null, leaseUntil: null},
    })
    return 'cleanup-retry'
  }
  await prisma.webPostVideoAsset.updateMany({
    where: owned, data: {state: 'CLEANED', uploadId: null, videoKey: null, coverKey: null, leaseToken: null, leaseUntil: null},
  })
  return 'cleaned'
}

// Renditions already committed and eligible for playback do not need the source object.
// Leave state, references and renditions intact even if raw-object deletion fails.
async function cleanupProcessedSource(storage: CleanupStorage, now: Date, leaseFree: Prisma.WebPostVideoAssetWhereInput) {
  const eligible: Prisma.WebPostVideoAssetWhereInput = {state: 'READY', uploadId: {not: null},
    videoKey: {not: null}, coverKey: {not: null}, nextAttemptAt: {lte: now}, AND: [leaseFree]}
  const row = await prisma.webPostVideoAsset.findFirst({where: eligible,
    orderBy: [{nextAttemptAt: 'asc'}, {id: 'asc'}], select: {id: true, rawKey: true, uploadId: true}})
  if (!row || !ID.test(row.id) || row.rawKey !== 'web-post-video/raw/' + row.id) return 'idle'
  const leaseToken = randomUUID()
  const claimed = await prisma.webPostVideoAsset.updateMany({where: {...eligible, id: row.id, uploadId: row.uploadId},
    data: {leaseToken, leaseUntil: new Date(now.getTime() + LEASE_MS)}})
  if (!claimed.count) return 'idle'
  const owned = {id: row.id, state: 'READY', leaseToken}
  try {
    await storage.deleteRaw(row.rawKey)
  } catch {
    await prisma.webPostVideoAsset.updateMany({where: owned,
      data: {nextAttemptAt: new Date(now.getTime() + RETRY_MS), leaseToken: null, leaseUntil: null}})
    return 'source-cleanup-retry'
  }
  await prisma.webPostVideoAsset.updateMany({where: owned, data: {uploadId: null, leaseToken: null, leaseUntil: null, nextAttemptAt: SOURCE_CLEANED_AT}})
  return 'source-cleaned'
}
