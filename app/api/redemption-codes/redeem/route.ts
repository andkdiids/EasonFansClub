import { NextResponse } from 'next/server'
import { RedemptionCenterError, redeemCode } from '@/lib/redemption-center'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' }

function errorResponse(error: unknown) {
  if (error instanceof RedemptionCenterError) {
    return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status: error.status, headers: noStore })
  }
  console.error('[redemption-codes.redeem]', error)
  return NextResponse.json({ ok: false, code: 'REDEMPTION_UNAVAILABLE', message: '兑换服务暂时不可用，请稍后重试' }, { status: 500, headers: noStore })
}

export async function POST(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/redemption-codes/redeem',
    ip: { limit: 20, windowSeconds: 60 },
    user: { limit: 10, windowSeconds: 60 },
  }, '兑换请求过于频繁，请稍后再试')
  if (limited) return limited

  const body = await request.json().catch(() => null) as { code?: unknown } | null
  if (typeof body?.code !== 'string') {
    return NextResponse.json({ ok: false, code: 'INVALID_CODE_FORMAT', message: '请输入兑换码' }, { status: 400, headers: noStore })
  }
  try {
    const result = await redeemCode(guard.user.id, body.code)
    return NextResponse.json({ ok: true, ...result }, { headers: noStore })
  } catch (error) {
    return errorResponse(error)
  }
}
