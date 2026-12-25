import { NextResponse } from 'next/server'
import { PharmacyError, readCommittedPharmacyDraw } from '@/lib/pharmacy'
import { rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }

export async function POST(request: Request) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  try {
    const result = await readCommittedPharmacyDraw({
      userId: guard.user.id,
      campaignId: typeof body?.campaignId === 'string' ? body.campaignId : '',
      idempotencyKey: typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : '',
      drawCount: body?.drawCount,
    })
    // Absence is not proof of rollback. A client retry can only use the original key.
    if (!result) return NextResponse.json({ ok: false, code: 'DRAW_RESULT_PENDING' }, { status: 404, headers })
    return NextResponse.json({ ok: true, data: { ...result, draw: result.draws[0] } }, { headers })
  } catch (error) {
    if (error instanceof PharmacyError) return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status: error.status, headers })
    console.error('[angel-gift.draw-result]', error)
    return NextResponse.json({ ok: false, code: 'DRAW_RESULT_UNAVAILABLE' }, { status: 503, headers })
  }
}
