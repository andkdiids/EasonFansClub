import { NextResponse } from 'next/server'
import { getPublicBeadProject, isValidStudioProjectId } from '@/lib/studio/public'
import { resolveStudioViewer } from '@/lib/studio/request-viewer'
import { enforceApiRateLimit } from '@/lib/security'

export const dynamic = 'force-dynamic'
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' }
  const auth = await resolveStudioViewer(request)
  if (auth.response) return auth.response
  const limited = await enforceApiRateLimit(request, auth.user?.id ?? null, {
    endpoint: '/api/studio/projects/public',
    ip: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited
  const { projectId } = await params
  if (!isValidStudioProjectId(projectId)) return NextResponse.json({ ok: false, message: '项目标识无效' }, { status: 400, headers })
  const project = await getPublicBeadProject(projectId, auth.user?.id)
  if (!project) return NextResponse.json({ ok: false, message: '作品不存在或暂不公开' }, { status: 404, headers })
  return NextResponse.json({ ok: true, project }, { headers })
}
