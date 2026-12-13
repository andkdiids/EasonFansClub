import { rejectInvalidRequestOrigin, requireSuperAdmin } from '@/lib/security'
import { probeStudioRepairCosVersioning } from '@/lib/studio/thumbnail-history-repair-cos'
import { createStudioRepairPreflightHandler } from '@/lib/studio/thumbnail-history-repair-preflight'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = createStudioRepairPreflightHandler({
  rejectOrigin: rejectInvalidRequestOrigin,
  requireSuperAdmin,
  readVersioning: probeStudioRepairCosVersioning,
})
