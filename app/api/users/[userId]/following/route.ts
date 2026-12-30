import { requireRequestUser } from '@/lib/security'
import { GET as getConnections } from '../connections/route'

type RouteContext = { params: Promise<{ userId: string }> }

// Compatibility for released Android builds. Reuse the existing visibility,
// pagination and current-viewer relation projection; never trust a query tab.
export async function GET(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const url = new URL(request.url)
  url.searchParams.set('tab', 'following')
  return getConnections(new Request(url, { headers: request.headers, method: 'GET' }), context)
}
