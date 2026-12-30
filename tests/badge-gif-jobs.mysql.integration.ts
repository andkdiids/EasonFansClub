import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import test from 'node:test'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import sharp from 'sharp'

const enabled = process.env.BADGE_GIF_MYSQL_ISOLATED === '1'

test('isolated MySQL leases one worker, rejects stale completion and keeps source through readiness', { skip: !enabled }, async () => {
  const database = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  assert.equal(database.hostname, '127.0.0.1')
  assert.ok(['/badge_gif_qa', '/badge_gif_focus_qa'].includes(database.pathname), 'expected an explicitly local GIF test schema')
  assert.equal(database.port, '56361')
  const [{ prisma }, {
    badgeGifPosterKey, badgeGifPrivateDisplayKey, claimBadgeGifJob, markBadgeGifVerified, queueStoredBadgeGif,
    renewBadgeGifLease, reserveBadgeGifSource,
  }] = await Promise.all([import('../lib/prisma'), import('../lib/badge-gif-jobs')])
  const admin = 'fixture-admin-badge-gif-only'
  try {
    assert.equal(await prisma.badgeGifAsset.count(), 0, 'expected a fresh local-only database')
    const reserved = await reserveBadgeGifSource(admin, 6_000_000)
    const now = new Date()
    assert.equal(await queueStoredBadgeGif(reserved.id, 'other-admin', reserved.sourceBytes, 'f'.repeat(64), now), false)
    assert.equal(await queueStoredBadgeGif(reserved.id, admin, reserved.sourceBytes, 'f'.repeat(64), now), true)
    const claims = (await Promise.all([0, 1, 2, 3].map(() => claimBadgeGifJob(now)))).filter(row => row !== null)
    assert.equal(claims.length, 1)
    const first = claims[0]
    assert.equal(first.id, reserved.id)
    assert.equal(first.attempts, 1)
    assert.equal(await renewBadgeGifLease(first.id, first.leaseToken, new Date(now.getTime() + 60_000)), true)
    assert.equal(await claimBadgeGifJob(new Date(now.getTime() + 91_000)), null)
    const restarted = await claimBadgeGifJob(new Date(now.getTime() + 151_000))
    assert.ok(restarted)
    assert.notEqual(restarted.leaseToken, first.leaseToken)
    assert.equal(restarted.attempts, 2)
    const proof = { displayBytes: 6_000_000, displaySha256: 'f'.repeat(64),
      width: 496, height: 496, frameCount: 130, durationCs: 500, rawRepeatCount: null, metBytesTarget: false }
    const completedAt = new Date(now.getTime() + 152_000)
    assert.equal(await markBadgeGifVerified(first.id, first.leaseToken, proof, completedAt), false)
    await assert.rejects(markBadgeGifVerified(restarted.id, restarted.leaseToken, { ...proof, displayBytes: 7_000_000 }, completedAt), /BADGE_GIF_PROOF_INVALID/)
    assert.equal(await markBadgeGifVerified(restarted.id, restarted.leaseToken, proof, completedAt), true)
    const ready = await prisma.badgeGifAsset.findUniqueOrThrow({ where: { id: restarted.id } })
    assert.equal(ready.state, 'READY')
    assert.equal(ready.sourceKey, reserved.sourceKey)
    assert.equal(ready.verifiedAt?.toISOString(), completedAt.toISOString())
    assert.equal(ready.displayKey, badgeGifPrivateDisplayKey(restarted.id, restarted.leaseToken))
    assert.equal(ready.posterKey, badgeGifPosterKey(restarted.id, restarted.leaseToken))
    assert.equal(await prisma.badge.count(), 0, 'ready verification must not mutate a live badge')

    const generated = await sharp(Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 0, 0, 0]),
      { raw: { width: 2, height: 2, channels: 4, pageHeight: 1 } })
      .gif({ delay: [30, 70], loop: 2, keepDuplicateFrames: true, dither: 0 }).toBuffer()
    const target = await prisma.badge.create({ data: { id: 'fixture-badge-gif-only', name: 'GIF QA Badge',
      slug: 'gif-qa-badge', code: 'GIF_QA_BADGE', visibility: 'PUBLIC', isActive:true, isEnabled:true, iconUrl: 'https://example.invalid/old.png' } })
    const second = await reserveBadgeGifSource(admin, generated.byteLength, target.id)
    assert.ok(await queueStoredBadgeGif(second.id, admin, generated.byteLength, createHash('sha256').update(generated).digest('hex')))
    const { processOneBadgeGifJob } = await import('../lib/badge-gif-worker')
    let savedGif = false, savedPoster = false, savedDetail = false
    const outcome = await processOneBadgeGifJob({
      openSource: async (key, size) => {
        assert.deepEqual([key, size], [second.sourceKey, generated.byteLength])
        return Readable.from([generated])
      },
      storeDisplay: async (key, path, bytes) => {
        assert.match(key, /^badge-gif\/ready\//)
        assert.equal(bytes, generated.byteLength)
        assert.deepEqual(await readFile(path), generated)
        savedGif = true
      },
      storePoster: async (key, bytes) => {
        const detail = /^badges\/motion\/.+\/detail-v1\.webp$/.test(key)
        if (!detail) assert.match(key, /^badges\/motion-posters\//)
        const metadata = await sharp(bytes).metadata()
        assert.deepEqual([metadata.format, metadata.width, metadata.height], ['webp', 2, 1])
        const last = await sharp(bytes).ensureAlpha().raw().toBuffer()
        assert.deepEqual(Array.from(last.subarray(0, 4)), [0, 0, 255, 255], 'poster shows the last frame, not the red opening frame')
        assert.equal(last[7], 0, 'poster keeps the transparent pixel in the last frame')
        if (detail) savedDetail = true
        else savedPoster = true
      },
    }, { ffmpeg: ffmpeg.path }, new AbortController().signal)
    assert.equal(outcome, 'ready')
    assert.ok(savedGif && savedPoster && savedDetail)
    const workerReady = await prisma.badgeGifAsset.findUniqueOrThrow({ where: { id: second.id } })
    assert.deepEqual([workerReady.state, workerReady.displayBytes, workerReady.frameCount, workerReady.durationCs], ['READY', generated.byteLength, 2, 10])

    const oldBadge = await prisma.badge.update({ where: { id: target.id }, data: { visibility:'HIDDEN' } })
    const { canPublishBadgeGifDetailPoster } = await import('../lib/badge-gif-jobs')
    assert.equal(await canPublishBadgeGifDetailPoster(target.id), false)
    assert.equal(await canPublishBadgeGifDetailPoster(null), false)
    await prisma.user.create({ data: { id: admin, username: 'fixture-gif-admin', usernameNormalized: 'fixture-gif-admin',
      nickname: 'Fixture GIF admin', passwordHash: 'test-only-unused' } })
    const otherBadge = await prisma.badge.create({ data: { id: 'fixture-badge-gif-other', name: 'Other GIF QA Badge',
      slug: 'gif-qa-other', code: 'GIF_QA_OTHER' } })
    const { attachReadyBadgeGif } = await import('../lib/badge-gif-attach')
    assert.equal((await attachReadyBadgeGif({ badgeId: otherBadge.id, assetId: second.id, actorId: admin, expectedRevision: otherBadge.updatedAt })).code, 'BADGE_GIF_ASSET_NOT_READY')
    assert.equal((await attachReadyBadgeGif({ badgeId: oldBadge.id, assetId: reserved.id, actorId: admin, expectedRevision: oldBadge.updatedAt })).code, 'BADGE_GIF_ASSET_NOT_READY')
    assert.equal((await attachReadyBadgeGif({ badgeId: oldBadge.id, assetId: second.id, actorId: 'not-owner', expectedRevision: oldBadge.updatedAt })).code, 'BADGE_GIF_ASSET_NOT_READY')
    const stale = new Date(oldBadge.updatedAt.getTime() - 1)
    assert.equal((await attachReadyBadgeGif({ badgeId: oldBadge.id, assetId: second.id, actorId: admin, expectedRevision: stale })).code, 'BADGE_GIF_STALE_BADGE')
    assert.equal((await prisma.badge.findUniqueOrThrow({ where: { id: oldBadge.id } })).iconUrl, oldBadge.iconUrl)
    const attached = await attachReadyBadgeGif({ badgeId: oldBadge.id, assetId: second.id, actorId: admin, expectedRevision: oldBadge.updatedAt })
    assert.equal(attached.code, 'ATTACHED')
    const changed = await prisma.badge.findUniqueOrThrow({ where: { id: oldBadge.id } })
    assert.equal(changed.motionAssetId, second.id)
    assert.equal(changed.visibility, 'HIDDEN')
    assert.match(changed.iconUrl ?? '', /\.webp$/)
    assert.equal(await prisma.adminActionLog.count({ where: { adminId: admin, action: 'BADGE_ANIMATED_ART_ATTACH' } }), 1)
    // Real public endpoint never grants hidden details, even with verified
    // media present on disk/storage. A public grant binds the exact output key.
    const { GET: motionGrant } = await import('../app/api/badges/[badgeId]/motion/route')
    const grantFlag = process.env.BADGE_GIF_DETAIL_ENABLED
    try {
      process.env.BADGE_GIF_DETAIL_ENABLED='1'
      // The public motion resource was already session-gated at middleware.
      // Authenticate the direct route fixture using the real mobile session guard too.
      process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
      process.env.JWT_SECRET=randomBytes(48).toString('hex')
      const {createMobileAccessToken}=await import('../lib/mobile-auth')
      const {setBetaAccessRequired}=await import('../lib/mobile-beta');await setBetaAccessRequired(false)
      const viewer=await prisma.user.create({data:{username:'gif-qa-viewer',usernameNormalized:'gif-qa-viewer',nickname:'gif-qa-viewer',passwordHash:'fixture-only',status:'ACTIVE',role:'USER',Profile:{create:{displayName:'gif-qa-viewer'}}}})
      const session=await prisma.mobileAuthSession.create({data:{userId:viewer.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
      const token=await createMobileAccessToken(viewer.id,session.id)
      const request = new Request('http://localhost/api/badges/'+oldBadge.id+'/motion',{headers:{Authorization:'Bearer '+token}})
      const context = { params:Promise.resolve({badgeId: oldBadge.id}) }
      assert.equal((await motionGrant(request,context)).status,404)
      await prisma.badge.update({where:{id:oldBadge.id},data:{visibility:'PUBLIC'}})
      const granted=await motionGrant(request,context)
      assert.equal(granted.status,200)
      const media=await granted.json()
      assert.equal(media.detailPosterUrl,media.url.replace(/display\.gif$/,'detail-v1.webp'))
      assert.equal(media.displayBytes,generated.length)
      assert.match(granted.headers.get('cache-control')||'',/no-store/)
      await prisma.badge.update({where:{id:oldBadge.id},data:{visibility:'HIDDEN'}})
      assert.equal((await motionGrant(request,context)).status,404)
    } finally {
      if(grantFlag===undefined)delete process.env.BADGE_GIF_DETAIL_ENABLED
      else process.env.BADGE_GIF_DETAIL_ENABLED=grantFlag
    }

    const interrupted = await reserveBadgeGifSource(admin, 1024)
    assert.ok(await queueStoredBadgeGif(interrupted.id, admin, 1024, 'a'.repeat(64), now))
    for (let i = 0; i < 3; i++) {
      assert.equal((await claimBadgeGifJob(new Date(now.getTime() + 91_000 * i)))?.attempts, i + 1)
    }
    assert.equal(await claimBadgeGifJob(new Date(now.getTime() + 273_000)), null)
    const exhausted = await prisma.badgeGifAsset.findUniqueOrThrow({ where: { id: interrupted.id } })
    assert.deepEqual([exhausted.state, exhausted.failureCode, exhausted.sourceKey], ['FAILED', 'WORKER_LEASE_EXHAUSTED', interrupted.sourceKey])
  } finally {
    await prisma.adminActionLog.deleteMany({ where: { adminId: admin } })
    await prisma.badge.deleteMany({ where: { id: { in: ['fixture-badge-gif-only', 'fixture-badge-gif-other'] } } })
    await prisma.user.deleteMany({ where: { id: admin } })
    await prisma.badgeGifAsset.deleteMany({ where: { uploaderId: admin } })
    await prisma.$disconnect()
  }
})
