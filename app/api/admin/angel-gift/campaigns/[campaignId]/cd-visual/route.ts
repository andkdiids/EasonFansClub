import { revalidatePath } from 'next/cache'
import { NextResponse } from 'next/server'
import { PharmacyError, setPharmacyCdVisual } from '@/lib/pharmacy'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0' }

export async function PATCH(request: Request, context: { params: Promise<{ campaignId: string }> }) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('angel_gift_manage')
  if (!guard.user) return guard.response
  const { campaignId } = await context.params
  if (Number(request.headers.get('content-length') || '0') > 512 * 1024) return NextResponse.json({ ok: false, message: '视觉配置过大。' }, { status: 413, headers })
  let body
  try {
    // Read capped bytes, including requests without a Content-Length.
    const reader = request.body?.getReader()
    if (!reader) return NextResponse.json({ ok: false, message: '缺少视觉配置。' }, { status: 400, headers })
    let size = 0, text = ''
    const decoder = new TextDecoder('utf-8', { fatal: true })
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 512 * 1024) {
        await reader.cancel()
        return NextResponse.json({ ok: false, message: '视觉配置过大。' }, { status: 413, headers })
      }
      text += decoder.decode(value, { stream: true })
    }
    body = JSON.parse(text + decoder.decode())
  } catch {
    return NextResponse.json({ ok: false, message: '视觉配置格式不正确。' }, { status: 400, headers })
  }
  if (!body || !Object.prototype.hasOwnProperty.call(body, 'config')) return NextResponse.json({ ok: false, message: '缺少视觉配置。' }, { status: 400, headers })
  try {
    const data = await setPharmacyCdVisual({ operatorId: guard.user.id, campaignId, visual: body.config, revision: body.revision })
    revalidatePath('/angel-gift')
    revalidatePath('/admin/angel-gift')
    return NextResponse.json({ ok: true, data }, { headers })
  } catch (error) {
    if (error instanceof PharmacyError) return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status: error.status, headers })
    console.error('[admin.angel-gift.cd-visual]', error)
    return NextResponse.json({ ok: false, message: '暂时无法保存 CD 视觉配置。' }, { status: 500, headers })
  }
}
