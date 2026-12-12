import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireSuperAdmin } from '@/lib/security'
import { createStudioAdminThumbnailRepairHandler } from '@/lib/studio/thumbnail-history-admin-handler'
import { createStudioRepairCosStorage } from '@/lib/studio/thumbnail-history-repair-cos'
import { attachStudioHistoryDerivativeIfCurrent } from '@/lib/studio/thumbnail-history-repair-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const handle = createStudioAdminThumbnailRepairHandler({
  enabled: () => process.env.STUDIO_HISTORY_REPAIR_ENABLED === 'true',
  rejectOrigin: rejectInvalidRequestOrigin,
  requireAdmin: requireSuperAdmin,
  storageFor: createStudioRepairCosStorage,
  auditedAttach: (expected, actorId) => attachStudioHistoryDerivativeIfCurrent(prisma, expected, actorId),
  readEligible: async (id, cutoff) => {
    const project = await prisma.studioProject.findFirst({
      where: {
        id, createdAt: { lte: cutoff }, toolSlug: 'beads', visibility: 'PUBLIC', reviewStatus: 'APPROVED',
        User: { status: 'ACTIVE', isDeleted: false },
        AND: [
          { OR: [{ thumbnailUrl: null }, { thumbnailUrl: '' }] },
          { OR: [{ physicalCoverImage: null }, { physicalCoverImage: '' }] },
        ],
      },
      select: {
        id: true, userId: true, toolSlug: true, visibility: true, reviewStatus: true, createdAt: true,
        updatedAt: true, thumbnailUrl: true, physicalCoverImage: true, data: true,
      },
    })
    return project ? { ...project, userActive: true } : null
  },
})

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  return handle(request, (await context.params).projectId)
}
