import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { getGrowthOverview } from '@/lib/growth-tasks/service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  try {
    const previewOnly = new URL(request.url).searchParams.get('mode') === 'preview'
    return NextResponse.json(await getGrowthOverview(guard.user.id, new Date(), { reconcile: !previewOnly }), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[growth.overview]', error)
    return NextResponse.json({ ok: false, message: '成长信息暂时无法加载' }, { status: 503 })
  }
}
