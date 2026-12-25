import assert from 'node:assert/strict'
import test from 'node:test'
import { shunChallengeTransferredAmount } from '../lib/shun-badge-progress'
import { resolveShunGuess, resolveShunTrust } from '../lib/shun-pack-rules'

test('actual challenge payouts count only opponent-funded transfers', () => {
  assert.equal(shunChallengeTransferredAmount(resolveShunTrust('KEEP', 'SPLIT')), 7)
  assert.equal(shunChallengeTransferredAmount(resolveShunTrust('SPLIT', 'KEEP')), 7)
  assert.equal(shunChallengeTransferredAmount(resolveShunTrust('SPLIT', 'SPLIT')), 0)
  assert.equal(shunChallengeTransferredAmount(resolveShunTrust('KEEP', 'KEEP')), 0)
  assert.equal(shunChallengeTransferredAmount(resolveShunTrust('KEEP', null)), 7)
  for (const outcome of [resolveShunGuess('ROCK', 'SCISSORS', 0), resolveShunGuess('ROCK', null, 0)]) {
    assert.ok('actorDelta' in outcome)
    assert.equal(shunChallengeTransferredAmount(outcome), 7)
  }
  for (let draw = 0; draw < 7; draw++) {
    const outcome = resolveShunGuess('SCISSORS', 'ROCK', 0, () => draw)
    assert.ok('actorDelta' in outcome)
    assert.equal(shunChallengeTransferredAmount(outcome), Math.ceil((draw + 1) / 2))
  }
  assert.equal(shunChallengeTransferredAmount({ actorDelta: 14, targetDelta: -7, subsidy: 0 }), 0)
  assert.equal(shunChallengeTransferredAmount({ actorDelta: null, targetDelta: null, subsidy: null }), 0)
})
