import { NextResponse } from 'next/server'
import { listUserRedemptions } from '@/lib/redemption-center'
import { requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const records = await listUserRedemptions(guard.user.id)
  return NextResponse.json({ records }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}
