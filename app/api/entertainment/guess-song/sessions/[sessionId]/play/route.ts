import { consumeRateLimit, rejectInvalidRequestOrigin, requireRequestUser, sanitizeText } from '@/lib/security'
import { requestGuessSongPlayback, reserveGuessSongPlayback } from '@/lib/guess-song-session'
import { getGuessSongBufferedClock, markGuessSongBufferWaiting } from '@/lib/guess-song-buffer-service'
import { guessSongError, guessSongOk, handleGuessSongError, withRouteTiming } from '@/lib/guess-song-api'

export const runtime = 'nodejs'
type Context = { params: Promise<{ sessionId: string }> }

export async function POST(request: Request, { params }: Context) {
  const startedAt = performance.now()
  if (rejectInvalidRequestOrigin(request)) return guessSongError('请求来源校验失败，请刷新后重试', 403)
  const guard = await requireRequestUser(request)
  if (!guard.user) return guessSongError('请先登录', guard.response.status)
  const limit = await consumeRateLimit(guard.user.id, 'guess-song-play', 60, 60)
  if (limit.limited) return guessSongError('播放请求过于频繁，请稍后再试', 429)
  const { sessionId } = await params
  const body = await request.json().catch(() => null) as {
    phase?: unknown
    questionId?: unknown
    requestKey?: unknown
    clientSessionToken?: unknown
  } | null
  try {
    const phase = body?.phase
    if (phase !== undefined && ((phase !== 'prepare' && phase !== 'confirm' && phase !== 'buffer-wait' && phase !== 'buffer-sync') || process.env.GUESS_SONG_PREPARED_PLAYBACK !== '1')) {
      return guessSongError('新播放流程暂不可用', 409, 'PREPARED_PLAYBACK_UNAVAILABLE')
    }
    const questionId = sanitizeText(body?.questionId, 100)
    const requestKey = sanitizeText(body?.requestKey, 100)
    const clientSessionToken = sanitizeText(body?.clientSessionToken, 2000) || null
    if (phase === 'buffer-wait' || phase === 'buffer-sync') {
      if (process.env.GUESS_SONG_BUFFER_RECOVERY !== '1') return guessSongError('缓冲补时暂不可用', 409)
      const binding = { userId: guard.user.id, sessionId, publicQuestionId: questionId, requestKey }
      if (phase === 'buffer-sync') return withRouteTiming(guessSongOk(await getGuessSongBufferedClock(binding)), startedAt)
      const waiting = await markGuessSongBufferWaiting(binding)
      return withRouteTiming(guessSongOk({ waiting }), startedAt)
    }
    if (phase === 'prepare') {
      const prepared = await reserveGuessSongPlayback({
        userId: guard.user.id, sessionId, publicQuestionId: questionId, requestKey, clientSessionToken,
      })
      const query = new URLSearchParams({ questionId, requestKey: prepared.requestKey, prepared: "1" })
      return withRouteTiming(guessSongOk({ requestKey: prepared.requestKey, audioUrl: '/api/entertainment/guess-song/sessions/' + encodeURIComponent(sessionId) + '/audio?' + query, expiresAt: prepared.expiresAt.toISOString(), bufferRecovery: process.env.GUESS_SONG_BUFFER_RECOVERY === '1' }), startedAt)
    }
    return withRouteTiming(guessSongOk(await requestGuessSongPlayback({
      userId: guard.user.id,
      sessionId,
      publicQuestionId: sanitizeText(body?.questionId, 100),
      requestKey: sanitizeText(body?.requestKey, 100),
      clientSessionToken,
      confirmPrepared: phase === 'confirm',
    })), startedAt)
  } catch (error) {
    return handleGuessSongError(error, 'sessions.play')
  }
}
