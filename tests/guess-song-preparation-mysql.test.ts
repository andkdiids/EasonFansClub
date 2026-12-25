import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const name = 'ecfc_guess_song_qa'
const fixturePort = process.env.GUESS_SONG_PREPARATION_QA_PORT ?? '33426'
const onlyTarget = 'mysql://root:local_guess_song_qa_463553f4@127.0.0.1:' + fixturePort + '/' + name
const enabled = process.env.GUESS_SONG_PREPARATION_MYSQL_QA === '1'

test('real isolated MySQL: first delivery, exact user binding, and concurrent confirmation', { skip: !enabled }, async () => {
  assert.match(fixturePort, /^33[4-9]\d{2}$/, 'Expected a reserved local fixture port')
  assert.equal(process.env.DATABASE_URL, onlyTarget, 'Only the disposable loopback database is allowed')
  process.env.JWT_SECRET = 'isolated-guess-song-q7DbMFW2hvf6Ydp'
  process.env.GUESS_SONG_MEDIA_GATEWAY_ENABLED = 'false'
  const { PrismaClient } = await import('@prisma/client')
  const measuredClient = new PrismaClient({ datasources:{db:{url:onlyTarget}}, log:[{ emit:'event', level:'query' }] })
  let queryCount = 0
  measuredClient.$on('query', () => { queryCount++ })
  const injected = globalThis as typeof globalThis & { prisma?: typeof measuredClient }
  injected.prisma = measuredClient
  const { prisma } = await import('../lib/prisma')
  assert.equal(prisma,measuredClient)
  const { issueQuestionAttemptToken, ensureClientSessionCredentials } = await import('../lib/guess-song-risk')
  const { guardGuessSongFirstAudioChunk } = await import('../lib/guess-song-first-audio-chunk')
  const { getGuessSongPlaybackSource, getPreparedGuessSongAudio, reserveGuessSongPlayback, requestGuessSongPlayback } = await import('../lib/guess-song-session')
  const prefix = 'listen-qa-' + randomUUID()
  const owner = prefix + '-owner'
  const outsider = prefix + '-different'
  const id = prefix + '-session'
  const qid = prefix + '-question'
  const publicId = prefix + '-public'
  const songId = prefix + '-song'
  const variantId = prefix + '-variant'
  const attempt = issueQuestionAttemptToken()
  try {
    for (const uid of [owner, outsider]) {
      await prisma.user.create({ data: { id: uid, username: uid, usernameNormalized: uid, passwordHash: 'isolated-unused', nickname: uid, status: 'ACTIVE' } })
    }
    await prisma.guessSongQuestion.create({ data: {
      id: songId, songTitle: 'Isolated verification fixture', difficulty: 'EASY',
      correctAnswer: 'A', wrongOption1: 'B', wrongOption2: 'C', wrongOption3: 'D',
      GuessSongAudioVariant: { create: { id: variantId, durationSeconds: 7, storagePath: 'qa-fixture/seven.mp3', fileSize: 10 } },
    } })
    const session = await prisma.guessSongSession.create({ data: {
      id, userId: owner, mode: 'EASY', expiresAt: new Date(Date.now() + 10 * 60_000),
      GuessSongSessionQuestion: { create: {
        id: qid, publicId, questionId: songId, position: 1, playbackDurationSeconds: 7, maxPlayCount: 5,
        correctOptionKey: 'A', optionsSnapshot: [{ key: 'A', label: 'A' }], questionAttemptTokenHash: attempt.hash,
      } },
    } })
    const { clientSessionToken } = await ensureClientSessionCredentials(session)
    const binding = { userId: owner, sessionId: id, publicQuestionId: publicId, requestKey: randomUUID(), clientSessionToken }
    const question = () => prisma.guessSongSessionQuestion.findUniqueOrThrow({ where: { id: qid } })
    const preparation = () => prisma.guessSongPlaybackPreparation.findUniqueOrThrow({ where: { sessionQuestionId: qid } })
    const code = (expected: string) => (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === expected

    await assert.rejects(reserveGuessSongPlayback({ ...binding, clientSessionToken: 'invalid' }), code('SESSION_TOKEN_INVALID'))
    const [a, b] = await Promise.all([reserveGuessSongPlayback(binding), reserveGuessSongPlayback({ ...binding, requestKey: randomUUID() })])
    assert.equal(a.requestKey, b.requestKey)
    const preparedBinding = { ...binding, requestKey: a.requestKey }
    assert.equal((await question()).playCount, 0)
    assert.equal((await question()).answerDeadlineAt, null)
    await assert.rejects(getPreparedGuessSongAudio({ ...preparedBinding, userId: outsider }), code('QUESTION_NOT_FOUND'))
    await assert.rejects(requestGuessSongPlayback({ ...preparedBinding, confirmPrepared: true }), code('PLAY_PREPARATION_INVALID'))
    assert.equal((await preparation()).mediaFirstByteAt, null)
    assert.equal((await question()).answerDeadlineAt, null)

    if (process.env.GUESS_SONG_QA_SLOW_DELIVERY === '1') {
      await delay(31_000)
      assert.equal((await question()).playCount, 0)
      assert.equal((await question()).answerDeadlineAt, null)
      assert.equal((await preparation()).mediaFirstByteAt, null)
    }
    await assert.rejects(getGuessSongPlaybackSource(preparedBinding),code('PLAY_REQUEST_REQUIRED'))
    let budgetChecks = 0
    const authorizePreparation = async () => { budgetChecks++ }
    await assert.rejects(getGuessSongPlaybackSource({ ...preparedBinding, userId: outsider, authorizePreparation }),code('QUESTION_NOT_FOUND'))
    assert.equal(budgetChecks,0)
    await assert.rejects(getGuessSongPlaybackSource({ ...preparedBinding, authorizePreparation: async () => { throw new Error('test rate guard blocked') } }),/rate guard blocked/)
    const before = queryCount
    await assert.rejects(getGuessSongPlaybackSource(preparedBinding),code('PLAY_REQUEST_REQUIRED'))
    await getPreparedGuessSongAudio(preparedBinding)
    const baselineQueries = queryCount - before
    const optimizedBefore = queryCount
    const media = await getGuessSongPlaybackSource({ ...preparedBinding, authorizePreparation })
    const optimizedQueries = queryCount - optimizedBefore
    assert.ok(optimizedQueries < baselineQueries,JSON.stringify({baselineQueries,optimizedQueries}))
    console.log('isolated prepared audio authorization', { baselineQueries,optimizedQueries })
    assert.equal(budgetChecks,1)
    assert.equal(media.storagePath,'qa-fixture/seven.mp3')
    assert.ok(media.claim)
    const response = guardGuessSongFirstAudioChunk(new Response('audio-data'), media.claim)
    assert.equal((await preparation()).mediaFirstByteAt, null)
    assert.equal(await response.text(), 'audio-data')
    const received = (await preparation()).mediaFirstByteAt!
    assert.ok(received)
    assert.equal((await question()).answerDeadlineAt, null)

    const confirm = () => requestGuessSongPlayback({ ...preparedBinding, confirmPrepared: true })
    const confirmations = await Promise.all([confirm(), confirm(), confirm()])
    assert.deepEqual(confirmations.map(value => value.playCount), [1, 1, 1])
    const played = await question()
    assert.equal(played.playCount, 1)
    assert.ok(played.firstPlayedAt && played.firstPlayedAt >= received)
    assert.equal(played.answerDeadlineAt!.getTime() - played.firstPlayedAt!.getTime(), 30_000)
    assert.equal(await prisma.guessSongPlayRequest.count({ where: { sessionQuestionId: qid } }), 1)
    assert.equal((await prisma.guessSongSession.findUniqueOrThrow({ where: { id } })).totalPlayCount, 1)
    assert.equal((await prisma.guessSongQuestion.findUniqueOrThrow({ where: { id: songId } })).playCount, 1)
    const committed = await getGuessSongPlaybackSource({ ...preparedBinding, authorizePreparation })
    assert.equal(committed.claim,null)
    assert.equal(committed.storagePath,media.storagePath)
    assert.equal(budgetChecks,1)
    await assert.rejects(reserveGuessSongPlayback(preparedBinding), code('PLAY_ALREADY_CONFIRMED'))
    assert.equal((await question()).answerDeadlineAt!.getTime(), played.answerDeadlineAt!.getTime())
    const { markGuessSongBufferWaiting, recoverGuessSongBuffer } = await import('../lib/guess-song-buffer-service')
    assert.equal(await markGuessSongBufferWaiting({ ...preparedBinding, userId: outsider }),false)
    assert.equal(await markGuessSongBufferWaiting({ ...preparedBinding, requestKey: randomUUID() }),false)
    const lowDeadline = (await question()).answerDeadlineAt!.getTime()
    assert.equal(await recoverGuessSongBuffer(preparedBinding, { pendingReadStartedAt: new Date(), payloadResumedAt: new Date() }),null)
    const pendingReadStartedAt = new Date()
    const observations = await Promise.all([markGuessSongBufferWaiting(preparedBinding),markGuessSongBufferWaiting(preparedBinding)])
    assert.equal(observations.filter(Boolean).length,1)
    assert.equal((await question()).answerDeadlineAt!.getTime(),lowDeadline)
    await delay(725)
    const payloadResumedAt = new Date()
    const evidence = { pendingReadStartedAt,payloadResumedAt }
    const grants = await Promise.all([recoverGuessSongBuffer(preparedBinding,evidence),recoverGuessSongBuffer(preparedBinding,evidence)])
    assert.equal(grants.filter(Boolean).length,1)
    const buffered = await question()
    assert.equal(buffered.playCount,1)
    const extension = buffered.answerDeadlineAt!.getTime()-lowDeadline
    assert.ok(extension >= 500 && extension <= 3_000)
    assert.equal(await recoverGuessSongBuffer(preparedBinding,evidence),null)

  } finally {
    await prisma.guessSongSession.deleteMany({ where: { id } })
    await prisma.guessSongQuestion.deleteMany({ where: { id: songId } })
    await prisma.user.deleteMany({ where: { id: { in: [owner, outsider] } } })
    delete injected.prisma
    await prisma.$disconnect()
  }
})
