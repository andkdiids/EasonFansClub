import { NextResponse } from 'next/server'
import { requireAdmin, sanitizeText } from '@/lib/security'
import { listManagedStickerPacks } from '@/lib/sticker-pack-admin'
import { PACK_LIFECYCLE, type PackLifecycle } from '@/lib/sticker-pack-lifecycle'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' }

export async function GET(request: Request) {
  const guard = await requireAdmin('sticker_manage', request)
  if (!guard.user) return guard.response
  const query = new URL(request.url).searchParams
  const lifecycle = query.get('lifecycle')
  if (lifecycle && !(PACK_LIFECYCLE as readonly string[]).includes(lifecycle)) {
    return NextResponse.json({ message: '无效的合集状态。' }, { status: 400, headers })
  }
  const rawPage = Number(query.get('page') || '1')
  const page = Number.isInteger(rawPage) ? Math.max(1, Math.min(rawPage, 5000)) : 1
  return NextResponse.json(await listManagedStickerPacks(sanitizeText(query.get('q'), 40),
    (lifecycle || undefined) as PackLifecycle | undefined, page), { headers })
}
