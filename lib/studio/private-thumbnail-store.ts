import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { uploadPrivateSiteImage } from '@/lib/site-media-storage'
import { headCosObject } from '@/lib/tencent-cos'
import { createStudioReadWave } from './thumbnail-read-wave'
import { readStudioThumbnailSource, sourceDigest } from './thumbnail-core'
import { writePrivateStudioThumbnail, type ThumbnailSnapshot } from './thumbnail-service'

const select = {
  id: true, userId: true, toolSlug: true, thumbnailUrl: true, updatedAt: true, visibility: true, reviewStatus: true,
  User: { select: { status: true, isDeleted: true } },
} as const

// Each wave uses one primary SELECT; owner, viewer, permission and current marker
// come from the same snapshot (do not merge authorization results across SQL calls).
type AuthorityRow = Omit<ThumbnailSnapshot, 'data' | 'userActive'> & { viewerId: string; userActive: bigint | number; canModerate: bigint | number }
const readAuthorityWave = createStudioReadWave(async (pairs) => {
  const inputs = pairs.map((pair) => {
    const [id, viewerId] = pair.split('/')
    return Prisma.sql`SELECT ${id} AS projectId, ${viewerId} AS viewerId`
  })
  return prisma.$queryRaw<AuthorityRow[]>(Prisma.sql`
    SELECT p.id, p.userId, p.toolSlug, p.thumbnailUrl, p.updatedAt, p.visibility, p.reviewStatus,
           v.id AS viewerId, (o.status = 'ACTIVE' AND o.isDeleted = false) AS userActive,
           (v.role = 'SUPER_ADMIN' OR g.userId IS NOT NULL) AS canModerate
    FROM (${Prisma.join(inputs, ' UNION ALL ')}) AS wanted
    JOIN StudioProject p ON p.id = wanted.projectId AND p.toolSlug = 'beads'
    JOIN User o ON o.id = p.userId
    JOIN User v ON v.id = wanted.viewerId AND v.status = 'ACTIVE' AND v.isDeleted = false AND v.uid > 0
    JOIN Profile pr ON pr.userId = v.id
    LEFT JOIN AdminPermission g ON g.userId = v.id AND g.permissionKey = 'studio_manage' AND g.enabled = true
  `)
}, (row) => row.id + '/' + row.viewerId)

export async function readPrivateThumbnailAuthority(projectId: string, viewerId: string) {
  const found = await readAuthorityWave(projectId + '/' + viewerId)
  if (!found) return null
  const { canModerate, userActive, ...row } = found
  return { row: { ...row, userActive: Boolean(userActive) }, canModerate: Boolean(canModerate) }
}

type PrivateThumbnailObjects = {
  putPrivateBytes: (key: string, bytes: Buffer) => Promise<void>
  checkScopedHead: (key: string) => Promise<boolean>
}

const privateCosObjects: PrivateThumbnailObjects = {
  putPrivateBytes: async (key, bytes) => { await uploadPrivateSiteImage({ key, body: bytes, contentType: 'image/webp', timeoutMs: 3000 }) },
  checkScopedHead: (key) => headCosObject(key, 3000),
}

export async function persistPrivateProjectThumbnail(snapshot: ThumbnailSnapshot, objects: PrivateThumbnailObjects = privateCosObjects) {
  return writePrivateStudioThumbnail(snapshot, {
    ...objects,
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
