import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { GUESS_SONG_ANSWER_SECONDS, GUESS_SONG_MODE_CONFIG } from './guess-song-config'
import { getGuessSongAnswerDeadline, getGuessSongBufferedDeadline } from './guess-song-playback-clock'

type BufferBinding = {
  userId: string
  sessionId: string
  publicQuestionId: string
  requestKey: string
}

async function lockFirstPreparedPlay(tx: Prisma.TransactionClient, binding: BufferBinding) {
  const [key] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM GuessSongSessionQuestion
    WHERE publicId = ${binding.publicQuestionId} AND sessionId = ${binding.sessionId} FOR UPDATE
  `
  if (!key) return null
  const now = new Date()
  const row = await tx.guessSongSessionQuestion.findUnique({
    where: { id: key.id },
    select: {
      id: true, playCount: true, position: true, answeredAt: true, firstPlayedAt: true, answerDeadlineAt: true, playbackDurationSeconds: true,
      GuessSongSession: { select: { id: true, userId: true, status: true, currentPosition: true, expiresAt: true, mode: true } },
      GuessSongPlaybackPreparation: { select: { requestKey: true, audioVariantId: true, expectedPlayCount: true, mediaFirstByteAt: true, expiresAt: true, stallObservedAt: true, stallCreditedAt: true } },
    },
  })
  const session = row?.GuessSongSession
  const preparation = row?.GuessSongPlaybackPreparation
  if (!row || !session || !preparation || session.id !== binding.sessionId || session.userId !== binding.userId ||
    session.status !== 'IN_PROGRESS' || session.currentPosition !== row.position || session.expiresAt <= now ||
    row.playCount !== 1 || row.answeredAt || !row.firstPlayedAt || !row.answerDeadlineAt || row.answerDeadlineAt <= now ||
    preparation.requestKey !== binding.requestKey || preparation.expectedPlayCount !== 0 || !preparation.mediaFirstByteAt ||
    preparation.expiresAt <= now || preparation.stallCreditedAt) return null
  const confirmation = await tx.guessSongPlayRequest.findUnique({
    where: { sessionQuestionId_requestKey: { sessionQuestionId: row.id, requestKey: binding.requestKey } },
    select: { audioVariantId: true, playCountAfter: true },
  })
  if (!confirmation || confirmation.playCountAfter !== 1 || confirmation.audioVariantId !== preparation.audioVariantId) return null
  return { row, session, preparation, now, deadline: row.answerDeadlineAt, firstPlayedAt: row.firstPlayedAt }
}

/** Authenticated waiting signal: the payload cannot grant or supply a time. */
export async function markGuessSongBufferWaiting(binding: BufferBinding) {
  return prisma.$transaction(async tx => {
    const current = await lockFirstPreparedPlay(tx, binding)
    if (!current || current.preparation.stallObservedAt) return false
    await tx.guessSongPlaybackPreparation.update({
      where: { sessionQuestionId: current.row.id },
      data: { stallObservedAt: current.now },
    })
    return true
  })
}

/** Called only by the server-owned upstream audio response reader. */
export async function recoverGuessSongBuffer(
  binding: BufferBinding,
  evidence: { pendingReadStartedAt: Date; payloadResumedAt: Date },
) {
  return prisma.$transaction(async tx => {
    const current = await lockFirstPreparedPlay(tx, binding)
    if (!current || !current.preparation.stallObservedAt) return null
    const { row, session, preparation, now, firstPlayedAt, deadline } = current
    const firstDeadline = getGuessSongAnswerDeadline(null, firstPlayedAt, row.playbackDurationSeconds, GUESS_SONG_MODE_CONFIG[session.mode].answerMode)
    const extended = getGuessSongBufferedDeadline({
      ...evidence, now, firstPlayableAt: firstPlayedAt, initialDeadline: firstDeadline, currentDeadline: deadline,
      stallObservedAt: preparation.stallObservedAt!, sessionExpiresAt: session.expiresAt,
    })
    if (!extended) return null
    await tx.guessSongSessionQuestion.update({ where: { id: row.id }, data: { answerDeadlineAt: extended } })
    await tx.guessSongPlaybackPreparation.update({ where: { sessionQuestionId: row.id }, data: { stallCreditedAt: now } })
    return extended
  }, { maxWait: 500, timeout: 1_200 })
}

// Return only the current authorized clock when the browser resumes.
export async function getGuessSongBufferedClock(binding: BufferBinding) {
  const row = await prisma.guessSongSessionQuestion.findFirst({
    where: {
      publicId: binding.publicQuestionId, sessionId: binding.sessionId, playCount: 1, answeredAt: null,
      GuessSongSession: { userId: binding.userId, status: 'IN_PROGRESS', expiresAt: { gt: new Date() } },
      GuessSongPlaybackPreparation: { requestKey: binding.requestKey, expectedPlayCount: 0, stallObservedAt: { not: null } },
    },
    select: { answerDeadlineAt: true },
  })
  const expires = row?.answerDeadlineAt ?? null
  return {
    answerDeadlineAt: expires?.toISOString() ?? null,
    answerAvailableAt: expires ? new Date(expires.getTime() - GUESS_SONG_ANSWER_SECONDS * 1000).toISOString() : null,
  }
}
