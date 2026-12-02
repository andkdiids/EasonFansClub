import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { generateRedemptionCodes } from '@/lib/redemption-center'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ campaignId: string }> }

export async function POST(request: Request, context: RouteContext) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null) as { quantity?: unknown; remark?: unknown } | null
  try {
    const { campaignId } = await context.params
    const result = await generateRedemptionCodes(
      guard.user.id,
      campaignId,
      Number(body?.quantity),
      typeof body?.remark === 'string' ? body.remark : null,
    )
    return NextResponse.json({ ok: true, ...result }, { status: 201, headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-codes.generate')
  }
}
