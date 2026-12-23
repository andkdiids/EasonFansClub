import { getGuessSongPlaybackSource, GuessSongServiceError } from '@/lib/guess-song-session'
import { streamProtectedGuessSongAudio } from '@/lib/protected-audio'
import { guardGuessSongFirstAudioChunk } from '@/lib/guess-song-first-audio-chunk'
import { recoverGuessSongBuffer } from '@/lib/guess-song-buffer-service'
import { streamAuthorizedGuessSongAudioGet } from '@/lib/guess-song-storage-get'
import { guessSongError, handleGuessSongError } from '@/lib/guess-song-api'
import { consumeRateLimit, requireRequestUser, sanitizeText } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ sessionId: string }> }

async function handle(request: Request, { params }: Context) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guessSongError('璇峰厛鐧诲綍', guard.response.status)

  const { sessionId } = await params
  const url = new URL(request.url)
  const publicQuestionId = sanitizeText(url.searchParams.get('questionId'), 100)
  const requestKey = sanitizeText(url.searchParams.get('requestKey'), 100)
  try {
    const preparedAllowed = url.searchParams.get('prepared') === '1' && process.env.GUESS_SONG_PREPARED_PLAYBACK === '1'
    const source = await getGuessSongPlaybackSource({
      userId: guard.user.id,
      sessionId,
      publicQuestionId,
      requestKey,
      authorizePreparation: preparedAllowed ? async () => {
        const budget = await consumeRateLimit(guard.user.id, 'guess-song-prepared-media', 60, 60)
        if (budget.limited) throw new GuessSongServiceError('音频请求过多，请稍后重试',429,'RATE_LIMITED')
      } : undefined,
    })
    const legacy = () => streamProtectedGuessSongAudio(request, source.storagePath, { reportListenTiming: true })
    const stream = request.method === 'GET' && process.env.GUESS_SONG_SINGLE_GET_AUDIO === '1'
      ? await streamAuthorizedGuessSongAudioGet(request, source.storagePath, legacy)
      : await legacy()
    if (!source.claim || request.method !== 'GET' || stream.headers.get('content-range')?.startsWith('bytes 0-1/')) return stream
    const userId = guard.user.id
    const trackRecovery = preparedAllowed && process.env.GUESS_SONG_BUFFER_RECOVERY === '1'
    const sampleTiming = process.env.GUESS_SONG_STREAM_TIMING === '1' && Math.random() < 0.05
    return guardGuessSongFirstAudioChunk(stream, source.claim, sampleTiming ? timing => {
      // Fixed-field summary only: no URL, user, session, object key, or request key.
      console.info('[guess-song:prepared-first-chunk]', timing)
    } : undefined, trackRecovery
      ? evidence => recoverGuessSongBuffer({ userId, sessionId, publicQuestionId, requestKey }, evidence)
      : undefined)
  } catch (error) {
    return handleGuessSongError(error, 'sessions.audio')
  }
}

export async function GET(request: Request, context: Context) {
  return handle(request, context)
}

export async function HEAD(request: Request, context: Context) {
  return handle(request, context)
}
