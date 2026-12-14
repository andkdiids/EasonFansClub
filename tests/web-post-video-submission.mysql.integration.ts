import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import {prisma} from '@/lib/prisma'
import {reserveSubmittedPostVideos} from '@/lib/web-post-video-submission'
import {parseVideoPolicy} from '@/lib/web-post-video-policy'

const enabled = process.env.WEB_POST_VIDEO_MYSQL_QA === '1'
function assertIsolated() {
  const url = new URL(process.env.DATABASE_URL || 'invalid')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '33393')
  assert.equal(url.pathname, '/ecfc_post_video_qa')
}

const policy = parseVideoPolicy({enabled: true, maxDurationSeconds: 15, maxBytes: 100_000,
  maxCount: 3, maxPixels: 2_100_000, maxFrameRate: 30, maxConcurrentUploads: 4, maxReservedUploadBytes: 300_000})
const ownerId = 'fixture-video-owner'

test('video submission atomically saves one durable post and one intent under concurrent ownership claims', {skip: !enabled}, async () => {
  assertIsolated()
  const id = randomUUID()
  const pending = randomUUID()
  const a = randomUUID(), b = randomUUID()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 120_000)
  const insert = async (assetId: string, state: string) => prisma.webPostVideoAsset.create({data: {
    id: assetId, requestId: randomUUID(), ownerId, state, rawKey: 'web-post-video/raw/' + assetId,
    reservedBytes: 1024, partBytes: 1024, partCount: 1, nextAttemptAt: now, expiresAt,
  }})
  const submit = (postId: string, requested: string[]) => prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('INSERT INTO Post (id) VALUES (?)', postId)
    return reserveSubmittedPostVideos(tx, {ownerId, postId, requested, policy, requiresReview: true, topicNames: ['异步视频'], now})
  })
  try {
    await insert(id, 'QUEUED')
    await insert(pending, 'FINALIZING')
    await assert.rejects(submit(a, [pending]), /unavailable_asset/)
    assert.equal(await prisma.webPostVideoSubmission.count({where: {postId: a}}), 0)
    const attempts = await Promise.allSettled([submit(a,[id]),submit(b,[id])])
    assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1)
    const intents = await prisma.webPostVideoSubmission.findMany({where: {postId: {in: [a,b]}}})
    assert.equal(intents.length, 1)
    assert.equal(intents[0].state, 'PROCESSING')
    assert.deepEqual(intents[0].assetIds, [id])
    assert.deepEqual(intents[0].topicNames, ['异步视频'])
    assert.equal((await prisma.webPostVideoAsset.findUniqueOrThrow({where:{id}})).consumedByPostId, intents[0].postId)
    const rows = await prisma.$queryRawUnsafe<{id: string}[]>('SELECT id FROM Post WHERE id IN (?,?)',a,b)
    assert.deepEqual(rows.map(row => row.id), [intents[0].postId])
  } finally {
    await prisma.$executeRawUnsafe('DELETE FROM Post WHERE id IN (?,?)',a,b)
    await prisma.webPostVideoAsset.deleteMany({where:{id:{in:[id,pending]}}})
    await prisma.$disconnect()
  }
})
