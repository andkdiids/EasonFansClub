import assert from 'node:assert/strict'
import { prisma } from '../../lib/prisma'
import { adjustRegistrationFeeBalance } from '../../lib/admin-registration-fee-balance'
import { clearSettledShunAccountData } from '../../lib/admin-user-deletion'
import { listMyShunChallenges } from '../../lib/shun-challenge-history'
import { shunAdvanceExclusive, shunStartExclusive, ShunError } from '../../lib/shun-master'
import { runExclusiveDeadlineSweep } from '../../lib/shun-notify-worker'
import { getShunPackOffer, purchaseShunPack, ShunPackPurchaseError } from '../../lib/shun-pack-purchase'

async function main() {
  assert.equal(process.env.SHUN_PACK_MYSQL_QA, '1')
  assert.equal(process.env.NODE_ENV, 'production')
  const url = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/ecfc_shun_pack_qa')
  const [release, mode, id, actorId, viewerId, instant] = process.argv.slice(2)
  assert.ok(release && id && actorId && viewerId)
  assert.ok(mode === 'blocked' || mode === 'choose' || mode === 'expiry')
  const at = new Date(instant)
  assert.ok(Number.isFinite(at.getTime()))
  process.chdir(release)

  const requestKey = '5eaefa00-fbd1-430c-83d1-0fc33ef5e57a'
  const disabled = (error: unknown) => error instanceof ShunError && error.code === 'DISABLED'
  assert.equal(await getShunPackOffer(actorId), null)
  await assert.rejects(purchaseShunPack(actorId, requestKey, 'a'.repeat(64)),
    (error: unknown) => error instanceof ShunPackPurchaseError && error.code === 'UNAVAILABLE')
  await assert.rejects(shunStartExclusive(actorId, { targetId: viewerId, kind: 'TRUST', choice: 'SPLIT', requestKey }), disabled)
  const choose = () => shunAdvanceExclusive(id, { viewerId, round: 1, choice: 'SPLIT' }, () => at)
  if (mode === 'blocked') {
    assert.equal(url.username, 'shun-inaccessible-test-fixture')
    await assert.rejects(choose, disabled)
    await runExclusiveDeadlineSweep(at)
  } else if (mode === 'choose') {
    const existing = await listMyShunChallenges(viewerId)
    assert.ok(existing?.challenges.some(challenge => challenge.id === id && challenge.status === 'WAITING'))
    await assert.rejects(prisma.$transaction(tx => adjustRegistrationFeeBalance(tx, {
      userId: viewerId, targetPoints: 0, reason: 'Isolated held balance guard', now: at,
    })), { message: 'SHUN_ESCROW_PENDING' })
    await assert.rejects(prisma.$transaction(tx => clearSettledShunAccountData(tx, viewerId)),
      { message: 'SHUN_ESCROW_PENDING' })
    assert.equal((await choose()).status, 'SETTLED')
  } else {
    await runExclusiveDeadlineSweep(at)
  }
}

void main().finally(() => prisma.$disconnect()).catch((error: unknown) => {
  console.error('isolated Shun servicing child failed', error instanceof Error ? error.name : 'Unknown')
  process.exitCode = 1
})
