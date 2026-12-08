import { createHash, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { claimOfficialAvatarFrame, OfficialFrameClaimError } from '@/lib/official-frame-claim'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema } from '@/lib/official-frame-offer'
import { resolveAvatarFrameExpiry } from '@/lib/avatar-frame'

const prefix = 'worker.official-avatar-frame.manual.'
const keyFor = (id: string) => prefix + id
const group = 'OFFICIAL_FRAME_BACKFILL'
const batchSize = 120
const leaseMs = 120_000
const previewValidityMs = 30 * 60_000

type Phase = 'previewing' | 'ready' | 'granting' | 'complete' | 'failed'
type Job = {
  id: string; actorId: string; phase: Phase; revision: string; cursor: string; leaseUntil: number;
  updatedAt: number; scanned: number; eligible: number; granted: number; failures: number;
  previewCount: number | null; error: string | null; checkpointsFailed: number;
}
export class OfficialFrameBackfillError extends Error {
  constructor(public readonly code: string, public readonly status = 409) { super(code) }
}

type FrameVersion = {
  officialOffer: Prisma.JsonValue | null
  defaultValidityType: string
  defaultValidityDays: number | null
  defaultExpiresAt: Date | null
}
export function officialFrameBackfillRevision(frame: FrameVersion) {
  const offer = officialFrameOfferSchema.parse(frame.officialOffer)
  return createHash('sha256').update(JSON.stringify([offer, frame.defaultValidityType,
    frame.defaultValidityDays, frame.defaultExpiresAt])).digest('hex')
}

async function getTarget(db: PrismaClient, frameId: string, now: Date) {
  const frame = await db.avatarFrame.findFirst({
    where: { id: frameId, status: 'ACTIVE', MarketProduct: null },
    select: { officialOffer: true, defaultValidityType: true, defaultValidityDays: true, defaultExpiresAt: true },
  })
  const parsed = officialFrameOfferSchema.safeParse(frame?.officialOffer)
  if (!frame || !parsed.success || parsed.data.mode !== 'CONDITIONAL_AUTO' || !frameOfferIsClaimable(parsed.data, now))
    throw new OfficialFrameBackfillError('OFFER_UNAVAILABLE')
  const expiry = resolveAvatarFrameExpiry({ validityType: frame.defaultValidityType, validityDays: frame.defaultValidityDays,
    expiresAt: frame.defaultExpiresAt, from: now })
  if (frame.defaultValidityType !== 'PERMANENT' && (!expiry || expiry <= now))
    throw new OfficialFrameBackfillError('OFFER_UNAVAILABLE')
  return { offer: parsed.data, revision: officialFrameBackfillRevision(frame) }
}

const load = (db: PrismaClient, frameId: string) => db.siteSetting.findUnique({ where: { key: keyFor(frameId) }, select: { value: true } })
const compareAndSet = (db: PrismaClient, frameId: string, previous: string, job: Job) =>
  db.siteSetting.updateMany({ where: { key: keyFor(frameId), value: previous }, data: { value: JSON.stringify(job) } })
const status = ({ id, phase, updatedAt, scanned, eligible, granted, failures, previewCount, error }: Job) =>
  ({ id, phase, updatedAt, scanned, eligible, granted, failures, previewCount, error })
export async function readOfficialFrameBackfill(frameId: string, db: PrismaClient = prisma) {
  const row = await load(db, frameId)
  return row ? status(JSON.parse(row.value) as Job) : null
}

export async function startOfficialFrameBackfill(frameId: string, actorId: string,
  input: { action: 'preview' } | { action: 'confirm'; previewId: string },
  db: PrismaClient = prisma, now = new Date()) {
  const target = await getTarget(db, frameId, now)
  const row = await load(db, frameId)
  const current = row ? JSON.parse(row.value) as Job : null
  if (input.action === 'preview' && (current?.phase === 'previewing' || current?.phase === 'granting'))
    return status(current)
  if (input.action === 'confirm' && current?.id === input.previewId && current.actorId === actorId &&
    (current.phase === 'granting' || current.phase === 'complete')) return status(current)
  if (input.action === 'confirm' && (!current || current.id !== input.previewId || current.phase !== 'ready' ||
    current.actorId !== actorId || current.revision !== target.revision || current.failures ||
    !current.eligible || current.updatedAt + previewValidityMs <= now.getTime()))
    throw new OfficialFrameBackfillError('PREVIEW_REQUIRED')
  const confirm = input.action === 'confirm'
  const next: Job = { id: confirm ? current!.id : randomUUID(), actorId, phase: confirm ? 'granting' : 'previewing',
    revision: target.revision, cursor: '', leaseUntil: 0, updatedAt: now.getTime(),
    scanned: 0, eligible: 0, granted: 0, failures: 0, error: null, checkpointsFailed: 0,
    previewCount: confirm ? current!.eligible : null }
  if (row) {
    if (!(await compareAndSet(db, frameId, row.value, next)).count) throw new OfficialFrameBackfillError('JOB_CHANGED')
  } else {
    try {
      await db.siteSetting.create({ data: { key: keyFor(frameId), group, value: JSON.stringify(next) } })
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new OfficialFrameBackfillError('JOB_CHANGED')
      throw err
    }
  }
  return status(next)
}

export async function advanceOfficialFrameBackfill(frameId: string, db: PrismaClient = prisma, clock = () => new Date()) {
  const row = await load(db, frameId)
  if (!row) return
  const job = JSON.parse(row.value) as Job
  const now = clock()
  if ((job.phase !== 'previewing' && job.phase !== 'granting') || job.leaseUntil > now.getTime()) return
  const leased: Job = { ...job, leaseUntil: now.getTime() + leaseMs }
  if (!(await compareAndSet(db, frameId, row.value, leased)).count) return
  const checkpoint = async (next: Job) => compareAndSet(db, frameId, JSON.stringify(leased), { ...next, leaseUntil: 0, updatedAt: clock().getTime() })
  let next = { ...job }
  try {
    const { offer, revision } = await getTarget(db, frameId, now)
    if (revision !== job.revision) throw new OfficialFrameBackfillError('OFFER_CHANGED')
    const exact = offer.conditions.find(rule => rule.kind === 'CHECKIN_DATE')
    const narrows = exact && 'date' in exact && (offer.rotation === 'ALL' || offer.conditions.length === 1)
    const users = await db.user.findMany({
      where: { id: { gt: job.cursor }, status: 'ACTIVE', isDeleted: false,
        ...(narrows ? { CheckIn: { some: { checkinDateKey: exact.date, type: 'NORMAL' } } } : {}),
        UserAvatarFrames: { none: { avatarFrameId: frameId } } },
      select: { id: true }, orderBy: { id: 'asc' }, take: batchSize,
    })
    const deadline = Date.now() + 20_000
    let completed = 0
    for (let i = 0; i < users.length && Date.now() < deadline; i += 6) {
      const usersToCheck = users.slice(i, i + 6)
      const results = await Promise.allSettled(usersToCheck.map(async ({ id }) => {
        if (job.phase === 'previewing') return (await readOfficialFrameProgress(db, id, offer, now)).eligible
        try {
          return (await claimOfficialAvatarFrame({ userId: id, frameId, trigger: 'automatic' },
            { db, clock, assertFrameVersion: frame => officialFrameBackfillRevision(frame) === job.revision })).created
        } catch (err) {
          if (err instanceof OfficialFrameClaimError && err.code !== 'OFFER_CHANGED' && err.status < 500) return false
          throw err
        }
      }))
      if (results.some(result => result.status === 'rejected' && result.reason instanceof OfficialFrameClaimError && result.reason.code === 'OFFER_CHANGED'))
        throw new OfficialFrameBackfillError('OFFER_CHANGED')
      const successful = results.filter(result => result.status === 'fulfilled' && result.value).length
      next.failures += results.filter(result => result.status === 'rejected').length
      if (job.phase === 'previewing') next.eligible += successful
      else { next.eligible += successful; next.granted += successful }
      completed += usersToCheck.length
      next.scanned += usersToCheck.length
      next.cursor = usersToCheck.at(-1)!.id
    }
    next.checkpointsFailed = 0
    if (completed === users.length && users.length < batchSize) {
      next.phase = next.failures ? 'failed' : job.phase === 'previewing' ? 'ready' : 'complete'
      next.error = next.failures ? 'CANDIDATES_FAILED' : null
    }
  } catch (err) {
    if (err instanceof OfficialFrameBackfillError) {
      next.phase = 'failed'
      next.error = err.code
    } else {
      next = { ...job, checkpointsFailed: job.checkpointsFailed + 1, error: 'RETRYING' }
      if (next.checkpointsFailed >= 3) { next.phase = 'failed'; next.error = 'SCAN_FAILED' }
    }
  }
  await checkpoint(next)
}

export async function advanceQueuedOfficialFrameBackfill(db: PrismaClient = prisma) {
  // Manual jobs are sparse; process one unlocked frame per scheduler invocation.
  const rows = await db.siteSetting.findMany({ where: { group }, orderBy: { updatedAt: 'asc' }, select: { key: true, value: true } })
  const next = rows.find(row => {
    const job = JSON.parse(row.value) as Job
    return (job.phase === 'previewing' || job.phase === 'granting') && job.leaseUntil <= Date.now()
  })
  if (next) await advanceOfficialFrameBackfill(next.key.slice(prefix.length), db)
}
