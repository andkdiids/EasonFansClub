import { NextResponse } from 'next/server'
import { redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { listBadgeOptions } from '@/lib/redemption-center'
import { requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

export async function GET() {
  const guard = await requireAdmin('redemption_code_manage')
  if (!guard.user) return guard.response
  const badges = await listBadgeOptions()
  return NextResponse.json({ badges }, { headers: redemptionNoStoreHeaders })
}
