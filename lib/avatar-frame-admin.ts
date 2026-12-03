import type { Prisma } from '@prisma/client'
import { publicImageUrl } from '@/lib/images'

export const avatarFrameAdminSelect = {
  id: true,
  name: true,
  description: true,
  imageUrl: true,
  storageKey: true,
  avatarScale: true,
  avatarOffsetX: true,
  avatarOffsetY: true,
  frameScale: true,
  status: true,
  sortOrder: true,
  defaultValidityType: true,
  defaultValidityDays: true,
  defaultExpiresAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AvatarFrameSelect

export type AvatarFrameAdminRow = Prisma.AvatarFrameGetPayload<{ select: typeof avatarFrameAdminSelect }>

export type AvatarFrameAdminStatsView = { grantedUsers: number; equippedUsers: number; records: number }

export function serializeAdminAvatarFrame(frame: AvatarFrameAdminRow, stats?: AvatarFrameAdminStatsView) {
  return {
    ...frame,
    imageUrl: publicImageUrl(frame.imageUrl) || frame.imageUrl,
    defaultExpiresAt: frame.defaultExpiresAt?.toISOString() ?? null,
    createdAt: frame.createdAt.toISOString(),
    updatedAt: frame.updatedAt.toISOString(),
    stats: stats ?? { grantedUsers: 0, equippedUsers: 0, records: 0 },
  }
}
