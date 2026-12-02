import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { createRedemptionCampaign, listRedemptionCampaigns } from '@/lib/redemption-center'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const includeArchived = new URL(request.url).searchParams.get('includeArchived') === '1'
    return NextResponse.json({ campaigns: await listRedemptionCampaigns({ includeArchived }) }, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.list')
  }
}

export async function POST(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ ok: false, code: 'INVALID_INPUT', message: '请求格式无效' }, { status: 400, headers: redemptionNoStoreHeaders })
  }
  try {
    const campaign = await createRedemptionCampaign(guard.user.id, body as Record<string, unknown>)
    return NextResponse.json({ campaign }, { status: 201, headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.create')
  }
}
