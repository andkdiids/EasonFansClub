import { requireRequestUser } from '@/lib/security'
import { getGuessSongSessionState } from '@/lib/guess-song-session'
import { guessSongError, guessSongOk, handleGuessSongError, withRouteTiming } from '@/lib/guess-song-api'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
type Context = { params: Promise<{ sessionId: string }> }

export async function GET(request: Request, { params }: Context) {
  const startedAt = performance.now()
  const guard = await requireRequestUser(request)
  if (!guard.user) return guessSongError('请先登录', guard.response.status)
  const { sessionId } = await params
  try {
    return withRouteTiming(guessSongOk(await getGuessSongSessionState(guard.user.id, sessionId)), startedAt)
  } catch (error) {
    return handleGuessSongError(error, 'sessions.get')
  }
}
