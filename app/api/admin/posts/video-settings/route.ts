import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireRequestAdmin } from '@/lib/security'
import { getVideoPostCompressionSettings, getVideoPostSettings, saveVideoPostSettings } from '@/lib/web-post-video-settings-store'
import { parseAdminVideoPostSettings, type VideoPostSettings } from '@/lib/web-post-video-settings'

import { parseVideoCompression, type VideoCompressionSettings } from '@/lib/web-post-video-compression'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store, max-age=0' }

function settingsForAdmin({pilotUserId, ...config}: VideoPostSettings, adminId: string) {
  return {...config, pilotForCurrentAdmin: pilotUserId === adminId}
}

export async function GET(request: Request) {
  const guard = await requireRequestAdmin(request, 'site_config_manage')
  if (!guard.user) return guard.response
  const [config, processing] = await Promise.all([getVideoPostSettings(), getVideoPostCompressionSettings()])
  return NextResponse.json({ config: {...settingsForAdmin(config, guard.user.id), processing} }, { headers })
}

export async function PATCH(request: Request) {
  const guard = await requireRequestAdmin(request, 'site_config_manage')
  if (!guard.user) return guard.response
  const originFailure = rejectInvalidRequestOrigin(request)
  if (originFailure) return originFailure
  const body: unknown = await request.json().catch(() => null)
  let input
  let processing: VideoCompressionSettings | undefined
  try {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid_settings')
    const {processing: rawProcessing, ...base} = body as Record<string, unknown>
    if (rawProcessing !== undefined) processing = parseVideoCompression(rawProcessing)
    input = parseAdminVideoPostSettings(base, guard.user.id)
  }
  catch { return NextResponse.json({ message: '视频发布设置格式不正确' }, { status: 400, headers }) }
  const config = await saveVideoPostSettings(input, guard.user.id, processing)
  return NextResponse.json({ config: {...settingsForAdmin(config, guard.user.id), processing: processing ?? await getVideoPostCompressionSettings()}, message: '视频发布设置已保存' }, { headers })
}
