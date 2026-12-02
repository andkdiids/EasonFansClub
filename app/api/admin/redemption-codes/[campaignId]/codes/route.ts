import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { listRedemptionCodes } from '@/lib/redemption-center'
import { requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ campaignId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const { campaignId } = await context.params
    const { searchParams } = new URL(request.url)
    const result = await listRedemptionCodes(campaignId, {
      status: searchParams.get('status') || undefined,
      page: Number(searchParams.get('page') || 1),
      reveal: searchParams.get('reveal') === '1',
      batchId: searchParams.get('batchId') || undefined,
    })
    return NextResponse.json(result, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.codes')
  }
}
