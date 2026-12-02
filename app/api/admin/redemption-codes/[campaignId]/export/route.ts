import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { buildRedemptionExport, type RedemptionExportFilter } from '@/lib/redemption-center'
import { requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ campaignId: string }> }

const FILTERS: RedemptionExportFilter[] = ['all', 'unused', 'redeemed']

export async function GET(request: Request, context: RouteContext) {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const { campaignId } = await context.params
    const { searchParams } = new URL(request.url)
    const requested = searchParams.get('filter') || 'all'
    const filter = FILTERS.includes(requested as RedemptionExportFilter) ? requested as RedemptionExportFilter : 'all'
    const result = await buildRedemptionExport(guard.user.id, campaignId, filter)
    return new NextResponse(new Uint8Array(result.buffer), {
      headers: {
        ...redemptionNoStoreHeaders,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="redemption-codes.xlsx"; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
        'X-Export-Count': String(result.count),
      },
    })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.export')
  }
}
