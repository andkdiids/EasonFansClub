import { prisma } from '@/lib/prisma'
import { uploadPrivateSiteImage } from '@/lib/site-media-storage'
import { headCosObject } from '@/lib/tencent-cos'
import { readStudioThumbnailSource, sourceDigest } from './thumbnail-core'
import { writePrivateStudioThumbnail, type ThumbnailSnapshot } from './thumbnail-service'

const select = {
  id: true, userId: true, toolSlug: true, thumbnailUrl: true, updatedAt: true, visibility: true, reviewStatus: true,
  User: { select: { status: true, isDeleted: true } },
} as const

function normalize<R extends { User: { status: string; isDeleted: boolean } }>(input: R) {
  const { User, ...row } = input
  return { ...row, userActive: User.status === 'ACTIVE' && !User.isDeleted }
}

export async function readPrivateThumbnailRow(id: string) {
  const row = await prisma.studioProject.findUnique({ where: { id }, select })
  return row ? normalize(row) : null
}

export async function persistPrivateProjectThumbnail(snapshot: ThumbnailSnapshot) {
  return writePrivateStudioThumbnail(snapshot, {
    putPrivateBytes: async (key, bytes) => { await uploadPrivateSiteImage({ key, body: bytes, contentType: 'image/webp', timeoutMs: 3000 }) },
    checkScopedHead: (key) => headCosObject(key, 3000),
    currentSourceCas: async (expected, expectedSource, marker) => prisma.$transaction(async (tx) => {
      // Lock only the DB CAS; never hold a DB lock during COS operations.
      await tx.$queryRaw`SELECT \`id\` FROM \`StudioProject\` WHERE \`id\` = ${expected.id} FOR UPDATE`
      const current = await tx.studioProject.findUnique({ where: { id: expected.id }, select: { ...select, data: true } })
      if (!current || current.userId !== expected.userId || current.toolSlug !== 'beads' ||
        current.thumbnailUrl !== expected.thumbnailUrl || current.updatedAt.getTime() !== expected.updatedAt.getTime() ||
        current.visibility !== expected.visibility || current.reviewStatus !== expected.reviewStatus ||
        (current.User.status === 'ACTIVE' && !current.User.isDeleted) !== expected.userActive) return false
      const pixels = readStudioThumbnailSource(current.data)
      if (!pixels.ok || sourceDigest(pixels) !== expectedSource) return false
      if (current.thumbnailUrl === marker) return true
      const changed = await tx.studioProject.updateMany({
        where: {
          id: current.id, userId: current.userId, toolSlug: 'beads',
          updatedAt: current.updatedAt, thumbnailUrl: current.thumbnailUrl,
          visibility: current.visibility, reviewStatus: current.reviewStatus,
        },
        data: { thumbnailUrl: marker, updatedAt: current.updatedAt },
      })
      return changed.count === 1
    }),
  })
}
