import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { visibleSeriesOffers } from '@/lib/avatar-frame-series'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema } from '@/lib/official-frame-offer'

/** Shared account-specific official-offer query; visibility is applied before limiting. */
export async function getOfficialFrameOffers(userId: string, search: string, now = new Date()) {
  const frames = await prisma.avatarFrame.findMany({
    include: { Series: { select: { id: true, name: true, version: true } } },
    where: { status: 'ACTIVE', MarketProduct: null, AND: [
      { officialOffer: { not: Prisma.DbNull } },
      { officialOffer: { path: '$.visible', equals: true } },
      { officialOffer: { path: '$.enabled', equals: true } },
      visibleSeriesOffers(userId),
    ], ...(search ? { OR: [{ name: { contains: search } }, { description: { contains: search } }] } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    take: 48,
  })
  const ids = frames.map(item => item.id)
  if (!ids.length) return []
  const owned = await prisma.userAvatarFrame.findMany({ where: { userId, avatarFrameId: { in: ids }, OR: [{ sourceType: 'OFFICIAL' }, { AvatarFrame: { seriesId: { not: null } } }] },
    select: { avatarFrameId: true, status: true, expiresAt: true } })
  const rights = new Map(owned.map(row => [row.avatarFrameId, row]))
  const offers = []
  // Bound concurrent reads per page; the claim rechecks current eligibility inside its transaction.
  for (let i = 0; i < frames.length; i += 4) {
    const batch = await Promise.all(frames.slice(i, i + 4).map(async frame => {
      const parsed = officialFrameOfferSchema.safeParse(frame.officialOffer)
      if (!parsed.success || !parsed.data.enabled || !parsed.data.visible) return null
      const offer = parsed.data
      const current = rights.get(frame.id)
      const progress = current ? null : await readOfficialFrameProgress(prisma, userId, offer, now)
      return { frame, offer, current, progress, valid: frameOfferIsClaimable(offer, now) }
    }))
    for (const value of batch) if (value) offers.push(value)
  }
  return offers
}
