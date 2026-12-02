import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { deleteOrArchiveRedemptionCampaign, getRedemptionCampaign, updateRedemptionCampaign } from '@/lib/redemption-center'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ campaignId: string }> }

export async function GET(_request: Request, context: RouteContext) {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const { campaignId } = await context.params
    return NextResponse.json({ campaign: await getRedemptionCampaign(campaignId) }, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.detail')
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const originError = rejectInvalidRequestOrigin(_request)
  if (originError) return originError
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const { campaignId } = await context.params
    const result = await deleteOrArchiveRedemptionCampaign(guard.user.id, campaignId)
    return NextResponse.json({ result }, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.delete')
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ ok: false, code: 'INVALID_INPUT', message: '请求格式无效' }, { status: 400, headers: redemptionNoStoreHeaders })
  }
  try {
    const { campaignId } = await context.params
    const campaign = await updateRedemptionCampaign(guard.user.id, campaignId, body as Record<string, unknown>)
    return NextResponse.json({ campaign }, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.update')
  }
}
