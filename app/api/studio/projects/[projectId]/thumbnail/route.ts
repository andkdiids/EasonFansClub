import { hasAdminPermission } from '@/lib/admin-permissions'
import { requireRequestUser } from '@/lib/security'
import { readPrivateThumbnailRow } from '@/lib/studio/private-thumbnail-store'
import { readGuardedStudioThumbnail } from '@/lib/studio/thumbnail-service'
import { getCosObject } from '@/lib/tencent-cos'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Cookie, Authorization',
}
type Context = { params: Promise<{ projectId: string }> }

export async function GET(request: Request, { params }: Context) {
  const auth = await requireRequestUser(request)
  if (!auth.user) return new Response(null, { status: auth.response.status, headers: HEADERS })
  const user = auth.user
  const { projectId } = await params
  const result = await readGuardedStudioThumbnail({ viewerId: user.id, projectId, digest: new URL(request.url).searchParams.get('v') }, {
    readRow: readPrivateThumbnailRow,
    canModerate: () => hasAdminPermission(user, 'studio_manage'),
    readPrivateBytes: (key) => getCosObject(key, 3000),
  })
  if (result.status !== 200) return new Response(null, { status: result.status, headers: HEADERS })
  return new Response(new Uint8Array(result.bytes), {
    headers: { ...HEADERS, 'Content-Type': 'image/webp', 'Content-Length': String(result.bytes.byteLength) },
  })
}
