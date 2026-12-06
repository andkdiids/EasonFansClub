import type { Prisma } from '@prisma/client'
import { lockStickerPack } from '@/lib/sticker-pack-access'
import { prisma } from '@/lib/prisma'
import { toPublicMediaUrl } from '@/lib/media-url'
import { nextPackState, type PackAdminAction, type PackLifecycle } from '@/lib/sticker-pack-lifecycle'

export const STICKER_PACK_AUDIT_PREFIX = 'STICKER_PACK_ADMIN_'

const summarySelect = {
  id: true, name: true, description: true, coverUrl: true, category: true,
  status: true, lifecycle: true, assetsDisabled: true, isOfficial: true, moderationStatus: true,
  reviewedAt: true, updatedAt: true, creatorId: true,
  creator: { select: { nickname: true, uid: true } },
  _count: { select: { stickers: true, UserStickerPack: true } },
} satisfies Prisma.StickerPackSelect

type Summary = Prisma.StickerPackGetPayload<{ select: typeof summarySelect }>

function view(pack: Summary) {
  const { _count, ...rest } = pack
  return { ...rest, coverUrl: toPublicMediaUrl(pack.coverUrl), stickerCount: _count.stickers, addedCount: _count.UserStickerPack }
}

export async function listManagedStickerPacks(query: string, lifecycle: PackLifecycle | undefined, page: number) {
  const limit = 25
  const where: Prisma.StickerPackWhereInput = {
    ...(lifecycle ? { lifecycle } : {}),
    ...(query ? { OR: [{ name: { contains: query } }, { id: query }] } : {}),
  }
  const [packs, total] = await prisma.$transaction([
    prisma.stickerPack.findMany({ where, take: limit, skip: (page - 1) * limit,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], select: summarySelect }),
    prisma.stickerPack.count({ where }),
  ])
  return { packs: packs.map(view), page, limit, total }
}

export async function getManagedStickerPack(packId: string) {
  const pack = await prisma.stickerPack.findUnique({
    where: { id: packId }, select: { ...summarySelect, rejectionReason: true,
      stickers: { take: 80, orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, url: true, enabled: true, isHidden: true } } },
  })
  if (!pack) return null
  const audit = await prisma.adminActionLog.findMany({
    where: { targetUserId: pack.creatorId, action: { startsWith: STICKER_PACK_AUDIT_PREFIX },
      detail: { path: '$.packId', equals: pack.id } },
    take: 30, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, action: true, createdAt: true, detail: true },
  })
  return { ...view(pack), rejectionReason: pack.rejectionReason, audit,
    stickers: pack.stickers.map((sticker) => ({ ...sticker, url: toPublicMediaUrl(sticker.url) })) }
}

export async function performStickerPackAdminAction(input: {
  packId: string; adminId: string; action: PackAdminAction; expectedUpdatedAt?: string
  edit?: { name: string; description: string | null; category: string | null }; reason?: string
}) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockStickerPack(tx, input.packId))) return { kind: 'missing' } as const
    const pack = await tx.stickerPack.findUnique({ where: { id: input.packId }, select: summarySelect })
    if (!pack) return { kind: 'missing' } as const
    const next = nextPackState(pack, input.action)
    if (next === null) return { kind: 'conflict' } as const
    const data = input.action === 'edit' ? input.edit : next
    if (!data) return { kind: 'conflict' } as const
    const changed = Object.entries(data).some(([key, value]) => pack[key as keyof typeof pack] !== value)
    if (!changed) return { kind: 'success', pack: view(pack), changed: false } as const
    if (input.expectedUpdatedAt && pack.updatedAt.toISOString() !== input.expectedUpdatedAt) return { kind: 'stale' } as const

    const updated = await tx.stickerPack.update({ where: { id: pack.id }, data, select: summarySelect })
    if (input.action === 'delete') {
      // Only library references are removed. Stickers, usage, reports, saved posts, replies,
      // chat messages and blob URLs stay intact, including foreign keys into Sticker.
      await tx.stickerFavorite.deleteMany({ where: { sticker: { packId: pack.id } } })
      await tx.userStickerPack.deleteMany({ where: { packId: pack.id } })
    }
    await tx.adminActionLog.create({ data: {
      adminId: input.adminId, targetUserId: pack.creatorId,
      action: STICKER_PACK_AUDIT_PREFIX + input.action.toUpperCase().replaceAll('-', '_'),
      detail: { packId: pack.id, before: { lifecycle: pack.lifecycle, assetsDisabled: pack.assetsDisabled, name: pack.name },
        after: { lifecycle: updated.lifecycle, assetsDisabled: updated.assetsDisabled, name: updated.name },
        previousAddedCount: pack._count.UserStickerPack, stickerCount: pack._count.stickers, reason: input.reason ?? null },
    } })
    const payload = view(updated)
    if (input.action === 'delete') payload.addedCount = 0
    return { kind: 'success', pack: payload, changed: true } as const
  }, { timeout: 15_000, maxWait: 5_000 })
}
