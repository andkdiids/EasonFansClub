import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { claimOfficialAvatarFrame, OfficialFrameClaimError } from '@/lib/official-frame-claim'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema } from '@/lib/official-frame-offer'

const prefix = 'worker.official-avatar-frame.'
const rotor = prefix + 'rotation'
const size = 250
export async function runOfficialAvatarFrameJob(db: PrismaClient = prisma, clock = () => new Date()) {
  const now = clock()
  const [rows, last] = await Promise.all([
    db.avatarFrame.findMany({ where: { status: 'ACTIVE', officialOffer: { not: Prisma.DbNull }, MarketProduct: null },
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
      UserAvatarFrames: { none: { avatarFrameId: target.id, sourceType: 'OFFICIAL' } },
    },
    select: { id: true }, orderBy: { id: 'asc' }, take: size,
  })
  let granted = 0
  let failures = 0
  for (let i = 0; i < candidates.length; i += 6) {
    const results = await Promise.allSettled(candidates.slice(i, i + 6).map(async ({ id }) => {
      if (!(await readOfficialFrameProgress(db, id, target.offer, now)).eligible) return false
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
  const value = candidates.length === size ? (candidates.at(-1)?.id || '') : ''
  await db.$transaction([
    db.siteSetting.upsert({ where: { key: settingKey }, create: { key: settingKey, value, group: 'INTERNAL' }, update: { value } }),
    db.siteSetting.upsert({ where: { key: rotor }, create: { key: rotor, value: target.id, group: 'INTERNAL' }, update: { value: target.id } }),
  ])
  // Failed users remain eligible for the next complete pass. The claim transaction
  // re-reads configuration and evidence and is safe to retry after job or host failure.
  return { scanned: candidates.length, granted, failures }
}
