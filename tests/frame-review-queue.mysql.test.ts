import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'

test('avatar-frame submission: immutable preview, review permissions, retries, publication and notification', {
  skip: process.env.ECFC_FRAME_REVIEW_MYSQL_QA !== '1',
}, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '33407')
  assert.equal(url.pathname, '/beethoven_market_qa')
  assert.equal(url.protocol, 'mysql:')
  const [{ prisma }, { reviewFrameSubmission }, { loadFrameQueue }] = await Promise.all([
    import('../lib/prisma'), import('../lib/studio/frame-review'), import('../lib/studio/frame-review-queue'),
  ])
  const tag = 'frame-review-qa-' + randomUUID()
  const user = async (label: string, role: 'USER' | 'SUPER_ADMIN' = 'USER') =>
    prisma.user.create({ data: { username: tag + label, usernameNormalized: tag + label, nickname: label, passwordHash: 'isolated-fixture', role } })
  const [creator, reviewer, outsider] = await Promise.all([user('-creator'), user('-reviewer', 'SUPER_ADMIN'), user('-outsider')])
  const pixels = Buffer.alloc(1024 * 1024 * 4)
  for (let x = 0; x < 1024; x++) for (let y = 0; y < 1024; y++) {
    if (x < 40 || x >= 984 || y < 40 || y >= 984) pixels[(y * 1024 + x) * 4 + 3] = 255
  }
  const png = await sharp(pixels, { raw: { width: 1024, height: 1024, channels: 4 } }).png().toBuffer()
  const asset = (purpose: 'FINAL' | 'DECORATION') => prisma.frameMarketAsset.create({ data: {
    ownerId: creator.id, storageKey: 'qa/' + tag + '/' + purpose + '.png',
    sha256: createHash('sha256').update(png).digest('hex'), purpose, width: 1024, height: 1024, bytes: png.length,
  } })
  const [finalAsset, decoration] = await Promise.all([asset('FINAL'), asset('DECORATION')])
  const submission = async (label: string) => {
    const project = await prisma.studioProject.create({ data: { userId: creator.id, toolSlug: 'avatar-frame', title: 'Mutable title', version: 1, reviewStatus: 'PENDING', data: {} } })
    const frozen = await prisma.frameSubmission.create({ data: {
      projectId: project.id, creatorId: creator.id, version: 1, finalAssetId: finalAsset.id,
      name: tag + label, description: 'Line one\nLine two', document: {}, sourceAssetIds: [decoration.id],
      copyrightDeclaration: 'isolated', AssetReferences: { create: { id: randomUUID(), projectId: project.id, assetId: decoration.id } },
    } })
    return { project, frozen }
  }
  const { project, frozen } = await submission('-approve')
  const declined = await submission('-reject')
  const queue = (await loadFrameQueue('PENDING', '', 1, project.id))[0]
  assert.equal(queue.sourceId, frozen.id)
  assert.equal(queue.title, frozen.name)
  assert.equal(queue.actions.editUrl, null)
  assert.equal(queue.summary, frozen.description)
  assert.equal(queue.createdAt, frozen.submittedAt.toISOString())
  assert.deepEqual(queue.media?.map(x => x.id), [finalAsset.id, decoration.id])
  let fail = true
  const objects = new Map<string, Buffer>()
  const storage = {
    readAsset: async (key: string) => { assert.equal(key, finalAsset.storageKey); return png },
    publishAsset: async ({ key, body }: { key: string; body: Uint8Array }) => {
      if (fail) throw Error('isolated storage failure')
      objects.set(key, Buffer.from(body))
      return 'https://example.invalid/' + key
    },
  }
  try {
    await assert.rejects(reviewFrameSubmission(outsider.id, frozen.id, 'APPROVED', '', storage), { code: 'REVIEW_PERMISSION_REVOKED' })
    await assert.rejects(reviewFrameSubmission(reviewer.id, frozen.id, 'APPROVED', '', storage), { code: 'APPROVAL_STORAGE_RETRY_NEEDED' })
    assert.equal(await prisma.frameMarketProduct.count({ where: { projectId: project.id } }), 0)
    assert.equal((await loadFrameQueue('PENDING', '', 1, frozen.id))[0].frameReview?.publishing, true)
    fail = false
    const [approved, replay] = await Promise.all([
      reviewFrameSubmission(reviewer.id, frozen.id, 'APPROVED', '', storage),
      reviewFrameSubmission(reviewer.id, frozen.id, 'APPROVED', '', storage),
    ])
    assert.equal(approved.product?.id, replay.product?.id)
    assert.equal(approved.submission.status, 'APPROVED')
    assert.equal(approved.product?.creatorId, creator.id)
    assert.equal(approved.product?.activeSubmissionId, frozen.id)
    assert.equal(approved.product?.listed, true)
    const reviewed = (await loadFrameQueue('ALL', '', 1, frozen.id))[0]
    assert.equal(reviewed.actions.editUrl, '/admin/avatar-frames#frame-' + approved.product?.avatarFrameId)
    assert.deepEqual(reviewed.media?.map(x => x.id), [finalAsset.id, decoration.id])
    assert.equal(objects.size, 1)
    assert.deepEqual([...objects.values()][0], png)
    assert.equal(await prisma.notification.count({ where: { recipientId: creator.id, key: 'frame-review:' + frozen.id + ':approved' } }), 1)
    assert.equal(await prisma.userAvatarFrame.count({ where: { userId: creator.id, avatarFrameId: approved.product?.avatarFrameId } }), 1)
    await assert.rejects(reviewFrameSubmission(reviewer.id, frozen.id, 'REJECTED', 'not allowed', storage), { code: 'ALREADY_REVIEWED' })
    const reject = () => reviewFrameSubmission(reviewer.id, declined.frozen.id, 'REJECTED', 'isolated reason', storage)
    const rejected = await Promise.all([reject(), reject()])
    assert.ok(rejected.every(({ submission, product }) => submission.status === 'REJECTED' && submission.rejectReason === 'isolated reason' && product === null))
    assert.equal(await prisma.notification.count({ where: { recipientId: creator.id, key: 'frame-review:' + declined.frozen.id + ':rejected' } }), 1)
  } finally {
    await prisma.$disconnect()
  }
})
