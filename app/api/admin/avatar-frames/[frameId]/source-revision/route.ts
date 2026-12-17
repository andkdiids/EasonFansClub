import { NextResponse } from 'next/server'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin, sanitizeText } from '@/lib/security'
import { readFrameUploadForm } from '@/lib/studio/frame-assets'
import { replaceApprovedFrameSource } from '@/lib/studio/admin-replace-frame-source'
import { AvatarFrameImageError } from '@/lib/avatar-frame-image-validation'
import { FrameMarketError } from '@/lib/avatar-frame-market'

export const runtime = 'nodejs'

export async function POST(request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, { endpoint: '/api/admin/avatar-frames/source-revision', user: { limit: 12, windowSeconds: 60 } })
  if (limited) return limited
  const { frameId } = await params
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(frameId)) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })
  try {
    const form = await readFrameUploadForm(request, 2)
    const original = form.get('original'), final = form.get('final')
    const reason = sanitizeText(form.get('reason'), 500)
    const expectedVersion = form.get('expectedVersion'), expectedRevision = form.get('expectedRevision')
    if (!(original instanceof File) || !(final instanceof File) || !reason || typeof expectedVersion !== 'string' ||
      typeof expectedRevision !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(expectedRevision) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(expectedVersion)) {
      return NextResponse.json({ message: '请选择原稿主图与成品 PNG，并填写修改原因后保存' }, { status: 400 })
    }
    return NextResponse.json(await replaceApprovedFrameSource({ adminId: guard.user.id, frameId, expectedVersion, expectedRevision, reason, original, final }), {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    if (error instanceof AvatarFrameImageError) return NextResponse.json({ message: error.message }, { status: error.status })
    if (error instanceof FrameMarketError) return NextResponse.json({ code: error.code,
      message: error.code === 'SOURCE_VERSION_CHANGED' ? '原稿有新版本或待审更改，请刷新确认后再修改' :
        error.code === 'ORIGINAL_LAYER_NOT_FOUND' ? '此批准版本没有可直接替换的原稿主图，请保留原稿并走独立设计改版' : '无法更新作品原稿与成品',
    }, { status: error.status })
    return NextResponse.json({ message: '暂未能确认替换完成，请刷新检查已发布版本' }, { status: 503 })
  }
}
