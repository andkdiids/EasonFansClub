import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { listRedemptionRecords } from '@/lib/redemption-center'
import { requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ campaignId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const { campaignId } = await context.params
    const { searchParams } = new URL(request.url)
    return NextResponse.json(await listRedemptionRecords(campaignId, { page: Number(searchParams.get('page') || 1) }), { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.records')
  }
}
