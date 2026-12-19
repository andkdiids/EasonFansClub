import assert from 'node:assert/strict'
import test from 'node:test'

const enabled = process.env.BADGE_GIF_MYSQL_ISOLATED === '1'

test('isolated MySQL leases one worker, rejects stale completion and keeps source through readiness', { skip: !enabled }, async () => {
  const database = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  assert.equal(database.hostname, '127.0.0.1')
  assert.equal(database.pathname, '/badge_gif_qa')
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
  } finally {
    await prisma.badgeGifAsset.deleteMany({ where: { uploaderId: admin } })
    await prisma.$disconnect()
  }
})
