import { normalizeAvatarFrameEffects } from '@/lib/avatar-frame-effects'
import type { Prisma } from '@prisma/client'
import { publicImageUrl } from '@/lib/images'
import { officialFrameOfferSchema } from '@/lib/official-frame-offer'

export const avatarFrameAdminSelect = {
  id: true,
  name: true,
  description: true,
  imageUrl: true,
  storageKey: true,
  avatarScale: true,
  avatarOffsetX: true,
  avatarOffsetY: true,
  frameScale: true, effects: true,
  status: true,
  sortOrder: true,
  defaultValidityType: true,
  defaultValidityDays: true,
  defaultExpiresAt: true,
  officialOffer: true,
  MarketProduct: { select: { listed: true, violationDisabled: true, activeSubmissionId: true } },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AvatarFrameSelect

export type AvatarFrameAdminRow = Prisma.AvatarFrameGetPayload<{ select: typeof avatarFrameAdminSelect }>

export type AvatarFrameAdminStatsView = { grantedUsers: number; equippedUsers: number; records: number }

export function serializeAdminAvatarFrame(frame: AvatarFrameAdminRow, stats?: AvatarFrameAdminStatsView) {
  const { officialOffer, MarketProduct, ...base } = frame
  const parsed = officialFrameOfferSchema.safeParse(officialOffer)
  return {
    ...base,
    effects: normalizeAvatarFrameEffects(frame.effects),
    source: MarketProduct ? 'CREATOR' as const : 'OFFICIAL' as const,
    distribution: parsed.success ? { mode: parsed.data.mode, visible: parsed.data.visible, enabled: parsed.data.enabled } : null,
    sourceRevisionId: MarketProduct?.activeSubmissionId ?? null,
    creatorMarketStatus: !MarketProduct ? null : MarketProduct.violationDisabled ? 'BLOCKED' as const : MarketProduct.listed && frame.status === 'ACTIVE' ? 'LISTED' as const : 'UNLISTED' as const,
    imageUrl: publicImageUrl(frame.imageUrl) || frame.imageUrl,
    defaultExpiresAt: frame.defaultExpiresAt?.toISOString() ?? null,
    createdAt: frame.createdAt.toISOString(),
    updatedAt: frame.updatedAt.toISOString(),
    stats: stats ?? { grantedUsers: 0, equippedUsers: 0, records: 0 },
  }
}
