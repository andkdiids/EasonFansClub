import { GUESS_SONG_ANSWER_SECONDS } from './guess-song-config'

export const GUESS_SONG_PREPARE_MS = 90_000
const GUESS_SONG_CONFIRM_GRACE_MS = 4_000

export function getGuessSongPreparationExpiry(now: Date, sessionExpiresAt: Date, answerDeadlineAt: Date | null) {
  return new Date(Math.min(
    now.getTime() + GUESS_SONG_PREPARE_MS,
    sessionExpiresAt.getTime(),
    answerDeadlineAt?.getTime() ?? Infinity,
  ))
}

type PlaybackPreparation = {
  requestKey: string
  audioVariantId: string
  expiresAt: Date
  expectedPlayCount: number
  mediaFirstByteAt: Date | null
}

export function getGuessSongConfirmationStart(
  preparation: PlaybackPreparation,
  current: { requestKey: string; audioVariantId: string; playCount: number; now: Date },
) {
  const { mediaFirstByteAt } = preparation
  if (
    preparation.requestKey !== current.requestKey ||
    preparation.audioVariantId !== current.audioVariantId ||
    preparation.expectedPlayCount !== current.playCount ||
    current.now >= preparation.expiresAt ||
    !mediaFirstByteAt || mediaFirstByteAt > current.now
  ) return null

  // The client may signal native media progress; only server times define the bound.
  return new Date(Math.min(current.now.getTime(), mediaFirstByteAt.getTime() + GUESS_SONG_CONFIRM_GRACE_MS))
}

export function getGuessSongAnswerDeadline(
  existingDeadline: Date | null,
  firstPlayAt: Date,
  playbackDurationSeconds: number,
  answerMode: 'INPUT' | 'CHOICE',
) {
  if (existingDeadline) return existingDeadline
  const listeningSeconds = answerMode === 'INPUT' ? playbackDurationSeconds : 0
  return new Date(firstPlayAt.getTime() + (listeningSeconds + GUESS_SONG_ANSWER_SECONDS) * 1000)
}

// Short, server-evidenced compensation for the first protected playback only.
export const GUESS_SONG_MAX_BUFFER_CREDIT_MS = 3_000
const MIN_BUFFER_OVERLAP_MS = 500

export function getGuessSongBufferedDeadline(input: {
  firstPlayableAt: Date
  initialDeadline: Date
  currentDeadline: Date
  sessionExpiresAt: Date
  pendingReadStartedAt: Date
  stallObservedAt: Date
  payloadResumedAt: Date
  now: Date
}) {
  const [played, initial, current, expires, pending, observed, resumed, now] = [
    input.firstPlayableAt, input.initialDeadline, input.currentDeadline, input.sessionExpiresAt,
    input.pendingReadStartedAt, input.stallObservedAt, input.payloadResumedAt, input.now,
  ].map(date => date.getTime())
  if (![played, initial, current, expires, pending, observed, resumed, now].every(Number.isFinite) ||
    current < initial || initial <= played || expires <= now || current <= now ||
    observed < played || observed < pending || resumed > now || resumed - observed < MIN_BUFFER_OVERLAP_MS) return null
  const maxDeadline = Math.min(initial + GUESS_SONG_MAX_BUFFER_CREDIT_MS, expires)
  const next = Math.min(maxDeadline, current + resumed - observed)
  return next > current ? new Date(next) : null
}
