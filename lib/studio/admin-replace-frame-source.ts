import { createHash, randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { FrameMarketError, withFrameTransactionRetry } from '@/lib/avatar-frame-market'
import { requireReviewAuthority } from '@/lib/studio/frame-review'
import { parseFrameDocument } from '@/lib/studio/frame-document'
import { storePrivateFrameAsset } from '@/lib/studio/frame-assets'
import { deleteFromCos, uploadToCos } from '@/lib/tencent-cos'

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

/** An operator replaces the current editable BODY and its separately prepared final PNG.
 * The old published approval, submitted asset references and creator rights are retained.
 */
export async function replaceApprovedFrameSource(input: {
  adminId: string; frameId: string; expectedVersion: string; expectedRevision: string; reason: string; original: File; final: File
}, { storeAsset = storePrivateFrameAsset, publishAsset = uploadToCos, removeCandidate = deleteFromCos } = {}) {
  const source = await prisma.frameMarketProduct.findUnique({ where: { avatarFrameId: input.frameId }, select: {
    id: true, creatorId: true, projectId: true, activeSubmissionId: true,
    AvatarFrame: { select: { updatedAt: true } },
    ActiveSubmission: { select: { version: true, status: true, document: true } },
    Project: { select: { version: true, userId: true, reviewStatus: true, toolSlug: true } },
  } })
  if (!source || source.Project.userId !== source.creatorId || source.Project.toolSlug !== 'avatar-frame') throw new FrameMarketError('PRODUCT_NOT_FOUND', 404)
  if (source.activeSubmissionId !== input.expectedRevision || source.AvatarFrame.updatedAt.toISOString() !== input.expectedVersion || source.ActiveSubmission.status !== 'APPROVED' ||
      source.Project.reviewStatus !== 'APPROVED' || source.Project.version !== source.ActiveSubmission.version) throw new FrameMarketError('SOURCE_VERSION_CHANGED')
  const document = parseFrameDocument(source.ActiveSubmission.document)
  if (!document?.layers.some(layer => layer.kind === 'BODY')) throw new FrameMarketError('ORIGINAL_LAYER_NOT_FOUND', 422)

  // Do not overwrite a shared object. Private assets use the same byte checks,
  // content hash and creator attribution as ordinary first-party author uploads.
  const original = await storeAsset(source.creatorId, input.original, 'ORIGINAL')
  const final = await storeAsset(source.creatorId, input.final, 'FINAL')
  const nextDocument = { ...document, layers: document.layers.map(layer => layer.kind === 'BODY' ? { ...layer, assetId: original.id } : layer) }
  const sourceIds = [...new Set(nextDocument.layers.map(layer => layer.assetId))]
  const allIds = [...new Set([...sourceIds, final.id])].sort()
  const key = 'avatar-frames/admin-revisions/' + randomUUID() + '.png'
  const url = await publishAsset({ key, body: Buffer.from(await input.final.arrayBuffer()), contentType: 'image/png' })

  try {
    return await withFrameTransactionRetry(() => prisma.$transaction(async tx => {
      for (const id of [...new Set([input.adminId, source.creatorId])].sort()) await tx.$queryRaw`SELECT id FROM User WHERE id=${id} FOR UPDATE`
      await requireReviewAuthority(tx, input.adminId)
      await tx.$queryRaw`SELECT id FROM StudioProject WHERE id=${source.projectId} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM FrameMarketProduct WHERE id=${source.id} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM AvatarFrame WHERE id=${input.frameId} FOR UPDATE`
      for (const id of allIds) await tx.$queryRaw`SELECT id FROM FrameMarketAsset WHERE id=${id} FOR UPDATE`
      const latest = await tx.frameMarketProduct.findUniqueOrThrow({ where: { id: source.id }, include: { ActiveSubmission: true, Project: true, AvatarFrame: true } })
      if (latest.activeSubmissionId !== source.activeSubmissionId || latest.Project.version !== source.Project.version ||
          latest.Project.reviewStatus !== 'APPROVED' || latest.AvatarFrame.updatedAt.toISOString() !== input.expectedVersion) throw new FrameMarketError('SOURCE_VERSION_CHANGED')
      const assets = await tx.frameMarketAsset.findMany({ where: { id: { in: allIds }, ownerId: latest.creatorId } })
      const kinds = new Map(assets.map(a => [a.id, a.purpose]))
      if (kinds.get(final.id) !== 'FINAL' || nextDocument.layers.some(layer => kinds.get(layer.assetId) !== (layer.kind === 'BODY' ? 'ORIGINAL' : 'DECORATION'))) throw new FrameMarketError('ASSET_OWNERSHIP_INVALID', 409)
      if (assets.filter(a => a.id !== final.id).reduce((size, a) => size + a.bytes, 0) > 10 * 1024 * 1024) throw new FrameMarketError('PROJECT_ASSETS_TOO_LARGE', 413)
      const version = latest.Project.version + 1
      const packed = nextDocument as Prisma.InputJsonValue
      const revision = await tx.frameSubmission.create({ data: {
        projectId: latest.projectId, creatorId: latest.creatorId, version, finalAssetId: final.id,
        document: packed, sourceAssetIds: sourceIds, name: latest.ActiveSubmission.name,
        description: latest.ActiveSubmission.description, copyrightDeclaration: latest.ActiveSubmission.copyrightDeclaration,
        status: 'APPROVED', reviewedById: input.adminId, reviewedAt: new Date(),
      } })
      await tx.frameAssetReference.createMany({ data: allIds.map(assetId => ({
        id: hash('submission:' + revision.id + ':' + assetId), assetId, projectId: latest.projectId, submissionId: revision.id,
      })) })
      await tx.frameAssetReference.deleteMany({ where: { projectId: latest.projectId, submissionId: null, assetId: { notIn: sourceIds } } })
      await tx.frameAssetReference.createMany({ skipDuplicates: true, data: sourceIds.map(assetId => ({
        id: hash('draft:' + latest.projectId + ':' + assetId), assetId, projectId: latest.projectId,
      })) })
      await tx.studioProject.update({ where: { id: latest.projectId }, data: { version, data: packed } })
      await tx.avatarFrame.update({ where: { id: input.frameId }, data: { imageUrl: url, storageKey: key } })
      await tx.frameMarketProduct.update({ where: { id: latest.id }, data: { activeSubmissionId: revision.id } })
      await tx.adminActionLog.create({ data: {
        adminId: input.adminId, targetUserId: latest.creatorId, action: 'FRAME_PRODUCT_SOURCE_REVISED',
        detail: { productId: latest.id, reason: input.reason, frameId: input.frameId, previousRevision: latest.activeSubmissionId,
          revision: revision.id, previousPublishedKey: latest.AvatarFrame.storageKey, originalAssetId: original.id, finalAssetId: final.id, key },
      } })
      return { revisionId: revision.id, version }
    }, { maxWait: 15000, timeout: 20000 }))
  } catch (error) {
    // Our domain errors are thrown inside the transaction callback and the
    // transaction wrapper propagates them only after rollback. No pointer to
    // this newly generated key can have committed. Connection/timeout errors
    // can lose a successful commit response: do not delete on ambiguity.
    if (error instanceof FrameMarketError) {
      await removeCandidate(key).catch(() => {
        console.warn('[frame-source-revision] candidate cleanup not confirmed', { key })
      })
    }
    throw error
  }
}
