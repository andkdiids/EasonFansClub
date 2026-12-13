import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireRequestAdmin } from '@/lib/security'
import { getVideoPostSettings, saveVideoPostSettings } from '@/lib/web-post-video-settings-store'
import { parseAdminVideoPostSettings, type VideoPostSettings } from '@/lib/web-post-video-settings'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store, max-age=0' }

function settingsForAdmin({pilotUserId, ...config}: VideoPostSettings, adminId: string) {
  return {...config, pilotForCurrentAdmin: pilotUserId === adminId}
}

export async function GET(request: Request) {
  const guard = await requireRequestAdmin(request, 'site_config_manage')
  if (!guard.user) return guard.response
  const config = await getVideoPostSettings()
  return NextResponse.json({ config: settingsForAdmin(config, guard.user.id) }, { headers })
}

export async function PATCH(request: Request) {
  const guard = await requireRequestAdmin(request, 'site_config_manage')
  if (!guard.user) return guard.response
  const originFailure = rejectInvalidRequestOrigin(request)
  if (originFailure) return originFailure
  const body: unknown = await request.json().catch(() => null)
  let input
  try { input = parseAdminVideoPostSettings(body, guard.user.id) }
  catch { return NextResponse.json({ message: '视频发布设置格式不正确' }, { status: 400, headers }) }
  const config = await saveVideoPostSettings(input, guard.user.id)
  return NextResponse.json({ config: settingsForAdmin(config, guard.user.id), message: '视频发布设置已保存' }, { headers })
}
