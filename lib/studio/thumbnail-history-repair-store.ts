import type { PrismaClient } from '@prisma/client'
import { writeUserOperationLog } from '../user-operation-log'
import { isStudioThumbnailId, parseThumbnailMarker, readStudioThumbnailSource, sourceDigest } from './thumbnail-core'
import { hasBlankStudioRepairCovers, type StudioRepairAttachment } from './thumbnail-history-repair'

/** A worker supplies an independently scoped maintenance Prisma client; no global app client or route. */
export function attachStudioHistoryDerivativeIfCurrent(db: Pick<PrismaClient, '$transaction'>, expected: StudioRepairAttachment, actorId?: string) {
  if (!hasBlankStudioRepairCovers(expected) || !isStudioThumbnailId(expected.id) || !isStudioThumbnailId(expected.userId)
    || !parseThumbnailMarker(expected.marker) || expected.toolSlug !== 'beads' || expected.visibility !== 'PUBLIC'
    || expected.reviewStatus !== 'APPROVED' || !expected.userActive || !(expected.createdAt <= expected.cutoff)) return Promise.resolve(false)
  return db.$transaction(async tx => {
    if (actorId !== undefined) {
      if (!isStudioThumbnailId(actorId)) return false
      // Runtime role/status must still hold after the private rendering/upload.
      const principals = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM User WHERE id = ${actorId} AND role = 'SUPER_ADMIN' AND status = 'ACTIVE' AND isDeleted = false FOR UPDATE`
      if (principals.length !== 1 || principals[0].id !== actorId) return false
    }
    // Lock only for re-reading original source & CAS; there is no COS/Sharp under the lock.
    await tx.$queryRaw`SELECT id FROM StudioProject WHERE id = ${expected.id} FOR UPDATE`
    const current = await tx.studioProject.findUnique({ where: { id: expected.id }, select: {
      id: true, userId: true, toolSlug: true, thumbnailUrl: true, physicalCoverImage: true, createdAt: true, updatedAt: true,
      visibility: true, reviewStatus: true, data: true,
    } })
    if (!current || current.id !== expected.id || current.userId !== expected.userId || current.toolSlug !== 'beads'
      || current.visibility !== 'PUBLIC' || current.reviewStatus !== 'APPROVED'
      || current.createdAt.getTime() !== expected.createdAt.getTime() || current.updatedAt.getTime() !== expected.updatedAt.getTime()
      || current.thumbnailUrl !== expected.thumbnailUrl || current.physicalCoverImage !== expected.physicalCoverImage) return false
    const original = readStudioThumbnailSource(current.data)
    if (!original.ok || sourceDigest(original) !== expected.sourceHash) return false
    const changed = await tx.$executeRaw`
      UPDATE StudioProject p JOIN User u ON u.id = p.userId
      SET p.thumbnailUrl = ${expected.marker}
      WHERE p.id = ${expected.id} AND p.userId = ${expected.userId} AND p.toolSlug = 'beads'
        AND p.visibility = 'PUBLIC' AND p.reviewStatus = 'APPROVED' AND p.createdAt = ${expected.createdAt}
        AND p.updatedAt = ${expected.updatedAt} AND p.createdAt <= ${expected.cutoff}
        AND CAST(p.thumbnailUrl AS BINARY) <=> ${expected.thumbnailUrl}
        AND CAST(p.physicalCoverImage AS BINARY) <=> ${expected.physicalCoverImage}
        AND u.status = 'ACTIVE' AND u.isDeleted = false`
    if (changed !== 1) return false
    if (actorId !== undefined) {
      await writeUserOperationLog(tx, {
        userId: expected.userId, operatorType: 'ADMIN', operatorUserId: actorId, category: 'CONTENT',
        action: 'STUDIO_THUMBNAIL_REPAIR', summary: 'Repaired an eligible Studio thumbnail',
        targetType: 'StudioProject', targetId: expected.id, source: 'studio-thumbnail-repair',
        metadata: {
          previousCoverWasNull: expected.thumbnailUrl === null, previousPhysicalCoverWasNull: expected.physicalCoverImage === null,
          sourceHash: expected.sourceHash, repairedDigest: parseThumbnailMarker(expected.marker),
          expectedUpdatedAt: expected.updatedAt.toISOString(),
        },
      })
    }
    return true
  }, { maxWait: 1000, timeout: 3000 })
}
