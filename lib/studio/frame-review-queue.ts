import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { type ReviewItem, type ReviewMedia, type ReviewStatus, reviewStatuses } from '@/lib/review-center'

export function frameQueueWhere(status: ReviewStatus | 'ALL', keyword: string): Prisma.FrameSubmissionWhereInput {
  const uid = /^\d{1,9}$/.test(keyword) ? Number(keyword) : null
  return {
    Project: { toolSlug: 'avatar-frame' },
    status: status === 'PENDING' ? { in: ['PENDING', 'APPROVING'] } : status === 'ALL' ? { in: [...reviewStatuses, 'APPROVING'] } : status,
    ...(keyword ? { OR: [
      { id: keyword }, { projectId: keyword }, { name: { contains: keyword } },
      { description: { contains: keyword } }, { Creator: { nickname: { contains: keyword } } },
      ...(uid === null ? [] : [{ Creator: { uid } }]),
    ] } : {}),
  }
}

/** Load the immutable submission, not the current mutable studio draft. */
export async function loadFrameQueue(status: ReviewStatus | 'ALL', keyword: string, take: number, targetId?: string): Promise<ReviewItem[]> {
  const where = frameQueueWhere(status, keyword)
  const rows = await prisma.frameSubmission.findMany({
    where: targetId ? { ...where, OR: [{ id: targetId }, { projectId: targetId }] } : where,
    orderBy: targetId ? [{ version: 'desc' }] : status === 'PENDING'
      ? [{ submittedAt: 'desc' }, { id: 'desc' }] : [{ reviewedAt: 'desc' }, { submittedAt: 'desc' }, { id: 'desc' }],
    take,
    select: {
      id: true, projectId: true, name: true, description: true, submittedAt: true, reviewedAt: true,
      rejectReason: true, status: true, creatorId: true, sourceAssetIds: true,
      Creator: { select: { id: true, uid: true, nickname: true } },
      FinalAsset: { select: { id: true, ownerId: true, purpose: true } },
      ActiveProduct: { select: { avatarFrameId: true } },
      Project: { select: { FrameMarketProduct: { select: { activeSubmissionId: true, AvatarFrame: { select: { name: true } } } } } },
      AssetReferences: { orderBy: { id: 'asc' }, select: { Asset: { select: { id: true, ownerId: true, purpose: true } } } },
    },
  })
  // Early submissions may predate reference rows; the immutable snapshot
  // records the original IDs, and the same owner check is applied below.
  const sourceIds = (value: unknown) => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  const ids = [...new Set(rows.flatMap(row => sourceIds(row.sourceAssetIds)))]
  const sources = ids.length ? await prisma.frameMarketAsset.findMany({
    where: { id: { in: ids }, purpose: { in: ['ORIGINAL', 'DECORATION'] } },
    select: { id: true, ownerId: true, purpose: true },
  }) : []
  const sourcesById = new Map(sources.map(asset => [asset.id, asset]))
  return rows.map((row) => {
    const publishing = row.status === 'APPROVING'
    const pending = row.status === 'PENDING' || publishing
    const media = new Map<string, ReviewMedia>()
    const add = (asset: typeof row.FinalAsset, label: string) => {
      if (asset.ownerId !== row.creatorId || media.has(asset.id)) return
      media.set(asset.id, { id: asset.id, src: '/api/studio/frame-assets/' + encodeURIComponent(asset.id), alt: label })
    }
    if (row.FinalAsset.purpose === 'FINAL') add(row.FinalAsset, '头像框成品（透明 PNG）')
    for (const { Asset } of row.AssetReferences) {
      if (Asset.purpose === 'ORIGINAL' || Asset.purpose === 'DECORATION') add(Asset, Asset.purpose === 'DECORATION' ? '头像框挂件' : '头像框原始素材')
    }
    for (const id of sourceIds(row.sourceAssetIds)) {
      const asset = sourcesById.get(id)
      if (asset) add(asset, asset.purpose === 'DECORATION' ? '头像框挂件' : '头像框原始素材')
    }
    const frameManagementUrl = row.status === 'APPROVED' && row.ActiveProduct
      ? '/admin/avatar-frames#frame-' + encodeURIComponent(row.ActiveProduct.avatarFrameId) : null
    return {
      id: row.id, sourceType: 'CREATION', sourceId: row.id, title: row.name,
      author: { id: row.Creator.id, uid: row.Creator.uid, name: row.Creator.nickname || 'E院用户', avatarUrl: null },
      authorId: row.creatorId, createdAt: row.submittedAt.toISOString(), status: pending ? 'PENDING' : row.status as ReviewStatus,
      cover: null, media: [...media.values()], summary: row.description, category: '头像框制作',
      relatedEntity: 'avatar-frame', reviewedAt: pending ? null : row.reviewedAt?.toISOString() ?? null, rejectReason: row.rejectReason, reviewer: null,
      frameReview: { projectId: row.projectId, publishing, ...(row.Project.FrameMarketProduct ? { published: { id: row.Project.FrameMarketProduct.activeSubmissionId, name: row.Project.FrameMarketProduct.AvatarFrame.name } } : {}) },
      actions: { approve: pending, reject: row.status === 'PENDING', edit: Boolean(frameManagementUrl), delete: false, editUrl: frameManagementUrl },
    }
  })
}
