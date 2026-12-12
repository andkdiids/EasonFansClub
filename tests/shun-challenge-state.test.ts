import { shunEscrowMovement, shunEscrowSnapshot } from '../lib/shun-escrow-movement'
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyChallengeChoice, challengeChoicesForViewer, challengeHold, escrowRelease, resolveChallenge,
  shunChallengeDeadline, effectiveShunChallengeDeadline, legacyShunChallengeDeadline, type ChallengeState } from '../lib/shun-challenge-state'

const now = new Date('2026-12-10T13:17:00Z')
const expiresAt = shunChallengeDeadline(now)
const guess: ChallengeState = { kind: 'GUESS_AFFECTION', round: 1, expiresAt, actorChoice: 'PAPER', targetChoice: null }

test('12h expiry is exclusive and independent of browser offset', () => {
  assert.equal(expiresAt.toISOString(), '2026-12-11T01:17:00.000Z')
  assert.equal(shunChallengeDeadline(expiresAt).toISOString(), '2026-12-11T13:17:00.000Z')
  assert.throws(() => applyChallengeChoice(guess, 'target', 'ROCK', 1, expiresAt), /DEADLINE/)
  assert.deepEqual(resolveChallenge(guess, expiresAt),
    { status: 'TIMED_OUT', fees: { actorDelta: 14, targetDelta: -7, subsidy: 7 } })
})

test('participant DTO does not contain a peer choice before completion', () => {
  assert.deepEqual(challengeChoicesForViewer(guess, 'target', false), { viewerChoice: null })
  assert.deepEqual(challengeChoicesForViewer(guess, 'target', true), { viewerChoice: null, peerChoice: 'PAPER' })
})

test('choice is immutable; same choice replays; stale rounds and invalid choices fail closed', () => {
  const snapshot = applyChallengeChoice(guess, 'target', 'PAPER', 1, now)
  assert.equal(snapshot.state.targetChoice, 'PAPER')
  assert.equal(applyChallengeChoice(snapshot.state, 'target', 'PAPER', 1, now).replayed, true)
  assert.throws(() => applyChallengeChoice(snapshot.state, 'target', 'ROCK', 1, now), /CHOICE_LOCKED/)
  assert.throws(() => applyChallengeChoice(guess, 'target', 'KEEP', 1, now), /INVALID_CHOICE/)
  assert.throws(() => applyChallengeChoice(guess, 'target', 'ROCK', 2, now), /STALE_ROUND/)
  assert.deepEqual(resolveChallenge(snapshot.state, now), { status: 'RESELECT', round: 2 })
  assert.equal(resolveChallenge({ ...snapshot.state, round: 2 }, now).status, 'CANCELLED')
})

test('escrow safely releases outcomes, including seven-credit counter against a four-credit hold', () => {
  assert.deepEqual(challengeHold('GUESS_AFFECTION'), { actor: 4, target: 7 })
  assert.deepEqual(challengeHold('TRUST'), { actor: 7, target: 7 })
  assert.deepEqual(escrowRelease('GUESS_AFFECTION', { actorDelta: -4, targetDelta: 7, subsidy: 3 }), { actor: 0, target: 14 })
  assert.throws(() => escrowRelease('GUESS_AFFECTION', { actorDelta: -5, targetDelta: 7, subsidy: 2 }), /INVALID/)
  assert.throws(() => escrowRelease('TRUST', { actorDelta: 7, targetDelta: 7, subsidy: 0 }), /INVALID/)
})

test('escrow audit accounts for multiple holds and a competing ordinary debit without calling a hold a charge', () => {
  const first = shunEscrowMovement(shunEscrowSnapshot(100, 0), 'HOLD', 7)
  const second = shunEscrowMovement(first.after, 'HOLD', 4)
  assert.deepEqual(second.after, { available: 89, held: 11, total: 100 })
  const afterNormalDebit = shunEscrowSnapshot(second.after.available - 12, second.after.held)
  const result = shunEscrowMovement(afterNormalDebit, 'SETTLE', 4, 14)
  assert.deepEqual(result.after, { available: 95, held: 7, total: 102 })
  const cancelled = shunEscrowMovement(result.after, 'RELEASE', 7)
  assert.deepEqual(cancelled.after, { available: 102, held: 0, total: 102 })
  assert.throws(() => shunEscrowMovement(cancelled.after, 'RELEASE', 7), RangeError)
})
test('08:00, 15:30 and 23:59 each receive 12 hours; legacy midnight is not a result', () => {
  for (const [start, end] of [
    ['2026-12-10T08:00:00+08:00', '2026-12-10T20:00:00+08:00'],
    ['2026-12-10T15:30:00+08:00', '2026-12-11T03:30:00+08:00'],
    ['2026-12-10T23:59:00+08:00', '2026-12-11T11:59:00+08:00'],
  ]) {
    const created = new Date(start)
    const deadline = new Date(end)
    assert.deepEqual(shunChallengeDeadline(created), deadline)
    assert.deepEqual(effectiveShunChallengeDeadline(created, legacyShunChallengeDeadline(created)), deadline)
    assert.deepEqual(effectiveShunChallengeDeadline(created, deadline), deadline)
  }
  const late = new Date('2026-12-10T23:59:00+08:00')
  const newGuess = { ...guess, expiresAt: shunChallengeDeadline(late) }
  assert.equal(resolveChallenge(newGuess, legacyShunChallengeDeadline(late)).status, 'WAITING')
  assert.equal(resolveChallenge(newGuess, newGuess.expiresAt).status, 'TIMED_OUT')
  const justBefore = new Date(newGuess.expiresAt.getTime() - 1)
  const accepted = applyChallengeChoice(newGuess, 'target', 'ROCK', 1, justBefore)
  assert.equal(resolveChallenge(accepted.state, justBefore).status, 'SETTLED')
  const trust: ChallengeState = { ...newGuess, kind: 'TRUST', actorChoice: 'SPLIT' }
  assert.deepEqual(resolveChallenge(trust, trust.expiresAt),
    { status: 'TIMED_OUT', fees: { actorDelta: 7, targetDelta: -7, subsidy: 0 } })
})
