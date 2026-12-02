import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { backfillRedemptionNotifications } from '@/lib/redemption-notifications'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

export async function GET() {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  try {
    const result = await backfillRedemptionNotifications({ apply: false, operatorId: guard.user.id })
    return NextResponse.json({ ok: true, dryRun: true, ...result }, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-notifications.backfill.preview')
  }
}

export async function POST(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null) as { confirm?: unknown; limit?: unknown } | null
  if (body?.confirm !== 'BACKFILL_REDEMPTION_NOTIFICATIONS') {
    return NextResponse.json({ ok: false, code: 'CONFIRM_REQUIRED', message: '需要确认参数后才能补发' }, { status: 400, headers: redemptionNoStoreHeaders })
  }
  try {
    const result = await backfillRedemptionNotifications({
      apply: true,
      operatorId: guard.user.id,
      limit: Number(body.limit) || undefined,
    })
    return NextResponse.json({ ok: true, dryRun: false, ...result }, { headers: redemptionNoStoreHeaders })
  } catch (error) {
    return redemptionErrorResponse(error, 'admin.redemption-notifications.backfill.apply')
  }
}
