import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { advanceQueuedOfficialFrameBackfill } from '@/lib/official-frame-backfill'
import { claimOfficialAvatarFrame, OfficialFrameClaimError } from '@/lib/official-frame-claim'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema } from '@/lib/official-frame-offer'

const prefix = 'worker.official-avatar-frame.'
const rotor = prefix + 'rotation'
const size = 250
const compensationIntervalMs = 5 * 60 * 1000
const leaseKey = prefix + 'lease'

export const officialFrameDiagnosticsKey = (frameId: string) => prefix + 'diagnostics.' + frameId

// Shared across Web workers, existing protected endpoint and scheduled-post fallback.
export async function runOfficialAvatarFrameCompensation() {
  try { await advanceQueuedOfficialFrameBackfill() } catch { console.error('[official-frame.admin-backfill.advance-failed]') }
  const now = new Date()
  const value = randomUUID()
  try {
    await prisma.siteSetting.create({ data: { key: leaseKey, value, group: 'INTERNAL' } })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const claimed = await prisma.siteSetting.updateMany({
      where: { key: leaseKey, updatedAt: { lte: new Date(now.getTime() - compensationIntervalMs) } },
      data: { value },
    })
    if (!claimed.count) return { scanned: 0, granted: 0, failures: 0, skipped: true }
  }
  const result = await runOfficialAvatarFrameJob()
  if (result.failures) console.error('[official-frame.compensation.partial]', result)
  return result
}
export async function runOfficialAvatarFrameJob(db: PrismaClient = prisma, clock = () => new Date()) {
  const now = clock()
  const [rows, last] = await Promise.all([
    db.avatarFrame.findMany({ where: { status: 'ACTIVE', seriesId: null, officialOffer: { not: Prisma.DbNull }, MarketProduct: null },
      select: { id: true, officialOffer: true }, orderBy: { id: 'asc' } }),
    db.siteSetting.findUnique({ where: { key: rotor }, select: { value: true } }),
  ])
  const offers = rows.flatMap(frame => {
    const result = officialFrameOfferSchema.safeParse(frame.officialOffer)
    return result.success && result.data.mode === 'CONDITIONAL_AUTO' && frameOfferIsClaimable(result.data, now)
      ? [{ id: frame.id, offer: result.data }] : []
  })
  const target = offers.find(frame => frame.id > (last?.value || '')) ?? offers[0]
  if (!target) return { scanned: 0, granted: 0, failures: 0 }
  const settingKey = prefix + target.id
  const cursor = await db.siteSetting.findUnique({ where: { key: settingKey }, select: { value: true } })
  const exactDay = target.offer.conditions.find(rule => rule.kind === 'CHECKIN_DATE')
  const narrowed = exactDay && 'date' in exactDay && (target.offer.rotation === 'ALL' || target.offer.conditions.length === 1)
  const candidates = await db.user.findMany({
    where: {
      id: { gt: cursor?.value || '' }, status: 'ACTIVE', isDeleted: false,
      ...(narrowed ? { CheckIn: { some: { checkinDateKey: exactDay.date, type: 'NORMAL' } } } : {}),
      UserAvatarFrames: { none: { avatarFrameId: target.id } },
    },
    select: { id: true }, orderBy: { id: 'asc' }, take: size,
  })
  let granted = 0
  let eligible = 0
  let failures = 0
  let scanned = 0
  const deadline = Date.now() + 35000
  for (let i = 0; i < candidates.length; i += 6) {
    if (Date.now() >= deadline) break
    const batch = candidates.slice(i, i + 6)
    scanned += batch.length
    const results = await Promise.allSettled(batch.map(async ({ id }) => {
      if (!(await readOfficialFrameProgress(db, id, target.offer, now)).eligible) return false
      eligible++
      try {
        return (await claimOfficialAvatarFrame({ userId: id, frameId: target.id, trigger: 'automatic' }, { db, clock })).created
      } catch (err) {
        if (err instanceof OfficialFrameClaimError && err.status < 500) return false
        throw err
      }
    }))
    granted += results.filter(result => result.status === 'fulfilled' && result.value).length
    failures += results.filter(result => result.status === 'rejected').length
  }
  const partial = scanned < candidates.length || candidates.length === size
  const value = partial ? (candidates[scanned - 1]?.id || cursor?.value || '') : ''
  const diagnosticsKey = officialFrameDiagnosticsKey(target.id)
  const diagnosticsValue = JSON.stringify({ checkedAt: now.toISOString(), scanned, eligible, granted, failures, partial,
    failureCode: failures ? 'BATCH_EVIDENCE_OR_GRANT_RETRY' : null })
  await db.$transaction([
    db.siteSetting.upsert({ where: { key: diagnosticsKey }, create: { key: diagnosticsKey, value: diagnosticsValue, group: 'INTERNAL' }, update: { value: diagnosticsValue } }),
    db.siteSetting.upsert({ where: { key: settingKey }, create: { key: settingKey, value, group: 'INTERNAL' }, update: { value } }),
    db.siteSetting.upsert({ where: { key: rotor }, create: { key: rotor, value: target.id, group: 'INTERNAL' }, update: { value: target.id } }),
  ])
  // Failed users remain eligible for the next complete pass. The claim transaction
  // re-reads configuration and evidence and is safe to retry after job or host failure.
  return { scanned, granted, failures }
}
