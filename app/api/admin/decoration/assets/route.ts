import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { uploadSiteImage } from '@/lib/site-media-storage'
import { decorationAssetKey, DecorationError, registerDecorationAsset } from '@/lib/site-decoration-server'
import { MAX_DECORATION_UPLOAD_BYTES, normalizeDecorationImage } from '@/lib/site-decoration-upload'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function POST(request: Request) {
  const denied = rejectInvalidRequestOrigin(request)
  if (denied) return denied
  const guard = await requireAdmin('site_config_manage')
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: 'admin_site_decoration_upload', user: { limit: 20, windowSeconds: 60 },
  }, '上传操作过于频繁，请稍后重试')
  if (limited) return limited
  const limit = MAX_DECORATION_UPLOAD_BYTES + 32_768
  const length = Number(request.headers.get('content-length'))
  if (length > limit) return NextResponse.json({ message: '装扮素材最大 3MB' }, { status: 413, headers })
  // Bound the stream itself before multipart parsing; chunked uploads have no Content-Length.
  const reader = request.body?.getReader()
  if (!reader) return NextResponse.json({ message: '未收到素材文件' }, { status: 400, headers })
  const chunks: Buffer[] = []
  let received = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.length
      if (received > limit) {
        await reader.cancel().catch(() => undefined)
        return NextResponse.json({ message: '装扮素材最大 3MB' }, { status: 413, headers })
      }
      chunks.push(Buffer.from(value))
    }
  } catch {
    return NextResponse.json({ message: '读取素材失败，请重试' }, { status: 400, headers })
  } finally {
    reader.releaseLock()
  }
  const payload = new Response(new Uint8Array(Buffer.concat(chunks)), {
    headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
  })
  const form = await payload.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || file.size > MAX_DECORATION_UPLOAD_BYTES)
    return NextResponse.json({ message: '请选择 3MB 以内的素材文件' }, { status: 400, headers })
  const image = await normalizeDecorationImage(Buffer.from(await file.arrayBuffer()))
  if (!image) return NextResponse.json({ message: '只支持 1600×1600 以内的静态透明 PNG 或 WebP' }, { status: 400, headers })
  const id = 'asset-' + randomUUID().replaceAll('-', '')
  try {
    await uploadSiteImage({ key: decorationAssetKey(id), body: image.bytes, contentType: 'image/webp' })
    return NextResponse.json({ asset: await registerDecorationAsset(guard.user.id, id, image.width, image.height) },
      { status: 201, headers })
  } catch (error) {
    return NextResponse.json({ message: error instanceof DecorationError ? error.message : '上传失败，请重试' },
      { status: error instanceof DecorationError ? error.status : 503, headers })
  }
}
