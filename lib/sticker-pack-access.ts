import type { Prisma } from '@prisma/client'
import { canUsePack, type PackLifecycle } from '@/lib/sticker-pack-lifecycle'

const eligiblePack = {
  status: 'APPROVED',
  moderationStatus: 'NORMAL',
  assetsDisabled: false,
} as const

export const listedStickerPackWhere = { ...eligiblePack, lifecycle: 'LISTED' } as const
export const ownedUsableStickerPackWhere = { ...eligiblePack, lifecycle: { not: 'DELETED' as const } }

export function usableStickerPackWhere(userId?: string): Prisma.StickerPackWhereInput {
  if (!userId) return listedStickerPackWhere
  return {
    ...eligiblePack,
    OR: [
      { lifecycle: 'LISTED' },
      { lifecycle: 'DELISTED', UserStickerPack: { some: { userId } } },
    ],
  }
}

export async function lockStickerPack(tx: Prisma.TransactionClient, packId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM StickerPack WHERE id = ${packId} FOR UPDATE`
  return rows.length === 1
}

export const STICKER_SEND_UNAVAILABLE = 'STICKER_SEND_UNAVAILABLE'

export async function assertStickerUsableInWrite(tx: Prisma.TransactionClient, userId: string, stickerId: string | null | undefined) {
  if (!stickerId) return
  const rows = await tx.$queryRaw<Array<{
    status: 'PENDING' | 'APPROVED' | 'REJECTED'; lifecycle: PackLifecycle
    moderationStatus: 'NORMAL' | 'VIOLATION'; stickerModerationStatus: 'NORMAL' | 'VIOLATION'
    enabled: number | bigint | boolean; isHidden: number | bigint | boolean
    assetsDisabled: number | bigint | boolean; membership: number | bigint | boolean
  }>>`
    SELECT p.status, p.lifecycle, p.moderationStatus, p.assetsDisabled,
      s.enabled, s.isHidden, s.moderationStatus AS stickerModerationStatus,
      EXISTS(SELECT 1 FROM UserStickerPack u WHERE u.packId = p.id AND u.userId = ${userId}) AS membership
    FROM Sticker s INNER JOIN StickerPack p ON p.id = s.packId
    WHERE s.id = ${stickerId} FOR UPDATE
  `
  const sticker = rows[0]
  if (!sticker || !sticker.enabled || sticker.isHidden || sticker.stickerModerationStatus !== 'NORMAL' ||
      !canUsePack({ ...sticker, assetsDisabled: Boolean(sticker.assetsDisabled) }, Boolean(sticker.membership))) {
    throw new Error(STICKER_SEND_UNAVAILABLE)
  }
}

export function isStickerSendUnavailable(error: unknown) {
  return error instanceof Error && error.message === STICKER_SEND_UNAVAILABLE
}
