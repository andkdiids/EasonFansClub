import { NextResponse } from 'next/server'
import { resolveStudioViewer } from '@/lib/studio/request-viewer'
import { getStudioProjectInteractionState } from '@/lib/studio/interactions'
import { isValidStudioProjectId } from '@/lib/studio/public'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ projectId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { projectId } = await context.params
  if (!isValidStudioProjectId(projectId)) return NextResponse.json({ ok: false, message: '项目标识无效' }, { status: 400 })
  const auth = await resolveStudioViewer(request)
  if (auth.response) return auth.response
  const viewer = auth.user
  const state = await getStudioProjectInteractionState(projectId, viewer?.id)
  if (!state) return NextResponse.json({ ok: false, message: '作品不存在或暂不公开' }, { status: 404 })
  return NextResponse.json({ ok: true, ...state }, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' } })
}
