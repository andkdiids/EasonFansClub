import { NextResponse } from 'next/server'
import { listShunDiagReports } from '@/lib/shun-diagnostics-store'
import { requireAdmin } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const guard = await requireAdmin('site_config_manage')
  if (!guard.user) return guard.response
  return NextResponse.json(
    { entries: listShunDiagReports() },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}
