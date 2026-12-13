import assert from 'node:assert/strict'
import test from 'node:test'
import type { DuelMatchResult } from '@/lib/guess-song-duel-protocol'
import { confirmedDuelCredit, confirmedGameCombo } from '@/lib/entertainment-motion'

function fixture(overrides: Partial<DuelMatchResult> = {}): DuelMatchResult {
  return {
    matchId: 'motion-qa-duel', mode: 'BUZZER', baseTotalQuestions: 30, status: 'FINISHED', finishReason: null,
    winnerId: 'fixture-winner', isDraw: false, rewardAmount: 27,
    reward: { granted: true, amount: 27, reason: 'GRANTED', rewardedAt: '2026-12-12T00:00:00.000Z' },
    startedAt: '2026-12-11T23:30:00.000Z', finishedAt: '2026-12-12T00:00:00.000Z',
    players: [],
    ...overrides,
  }
}

test('only the rewarded viewer sees a confirmed duel credit', () => {
  assert.equal(confirmedDuelCredit(fixture(), 'fixture-winner'), 27)
  assert.equal(confirmedDuelCredit(fixture(), 'fixture-opponent'), 0)
  assert.equal(confirmedDuelCredit(fixture({ status: 'INVALID' }), 'fixture-winner'), 0)
  assert.equal(confirmedDuelCredit(fixture({ isDraw: true }), 'fixture-winner'), 0)
  assert.equal(confirmedDuelCredit(fixture({ reward: { granted: false, amount: 27, reason: 'REWARD_FAILED', rewardedAt: null } }), 'fixture-winner'), 0)
})

test('combo reflects only a confirmed correct response and authoritative streak', () => {
  assert.equal(confirmedGameCombo(false, 5), null)
  assert.equal(confirmedGameCombo(true, null), null)
  assert.equal(confirmedGameCombo(true, 1), null)
  assert.equal(confirmedGameCombo(true, 5), 5)
})
