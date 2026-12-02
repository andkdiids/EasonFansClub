import { NextResponse } from 'next/server'
import { RedemptionCenterError } from '@/lib/redemption-center'

export const redemptionNoStoreHeaders = { 'Cache-Control': 'private, no-store, max-age=0' }

export function redemptionErrorResponse(error: unknown, scope: string) {
  if (error instanceof RedemptionCenterError) {
    return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status: error.status, headers: redemptionNoStoreHeaders })
  }
  console.error(`[${scope}]`, error)
  return NextResponse.json({ ok: false, code: 'REDEMPTION_UNAVAILABLE', message: '兑换服务暂时不可用，请稍后重试' }, { status: 500, headers: redemptionNoStoreHeaders })
}
