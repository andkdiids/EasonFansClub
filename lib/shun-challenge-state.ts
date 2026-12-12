import { SHUN_EXCLUSIVE_RULES, resolveShunGuess, resolveShunTrust, type GuessChoice, type TrustChoice } from './shun-pack-rules'

export type ChallengeKind = 'GUESS_AFFECTION' | 'TRUST'
export type ChallengeChoice = GuessChoice | TrustChoice
export type ChallengeSeat = 'actor' | 'target'
export type ChallengeState = {
  kind: ChallengeKind
  round: number
  expiresAt: Date
  actorChoice: ChallengeChoice | null
  targetChoice: ChallengeChoice | null
}
type Fees = { actorDelta: number; targetDelta: number; subsidy: number }

export function challengeHold(kind: ChallengeKind) {
  return kind === 'TRUST'
    ? { actor: SHUN_EXCLUSIVE_RULES.trust.stake, target: SHUN_EXCLUSIVE_RULES.trust.stake }
    : { actor: Math.ceil(SHUN_EXCLUSIVE_RULES.guess.reverseMax / 2), target: SHUN_EXCLUSIVE_RULES.guess.base }
}

export const SHUN_CHALLENGE_WINDOW_MS = 12 * 60 * 60 * 1000


export function shunChallengeDeadline(now: Date) {
  const started = now.getTime()
  if (!Number.isFinite(started)) throw new RangeError('INVALID_SHUN_CHALLENGE_TIME')
  return new Date(started + SHUN_CHALLENGE_WINDOW_MS)
}

export function legacyShunChallengeDeadline(now: Date) {
  const shift = 8 * 60 * 60 * 1000
  const clock = new Date(now.getTime() + shift)
  if (Number.isNaN(clock.getTime())) throw new RangeError('INVALID_SHUN_CHALLENGE_TIME')
  return new Date(Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate() + 1) - shift)
}

function isGuess(value: unknown): value is GuessChoice {
  return value === 'SCISSORS' || value === 'ROCK' || value === 'PAPER'
}
function isTrust(value: unknown): value is TrustChoice {
  return value === 'SPLIT' || value === 'KEEP'
}
export function isShunChallengeChoice(kind: ChallengeKind, value: unknown): value is ChallengeChoice {
  return kind === 'GUESS_AFFECTION' ? isGuess(value) : isTrust(value)
}

export class ShunChallengeStateError extends Error {
  constructor(readonly code: 'INVALID_CHOICE' | 'STALE_ROUND' | 'CHOICE_LOCKED' | 'DEADLINE') { super(code) }
}

export function applyChallengeChoice(state: ChallengeState, seat: ChallengeSeat,
  choice: unknown, expectedRound: number, now: Date) {
  if (now >= state.expiresAt) throw new ShunChallengeStateError('DEADLINE')
  if (state.round !== expectedRound) throw new ShunChallengeStateError('STALE_ROUND')
  if (!isShunChallengeChoice(state.kind, choice)) throw new ShunChallengeStateError('INVALID_CHOICE')
  const field = seat === 'actor' ? 'actorChoice' : 'targetChoice'
  const prior = state[field]
  if (prior === choice) return { state, replayed: true }
  if (prior !== null) throw new ShunChallengeStateError('CHOICE_LOCKED')
  return { state: { ...state, [field]: choice }, replayed: false }
}

export type ChallengeResolution =
  | { status: 'WAITING' }
  | { status: 'RESELECT'; round: number }
  | { status: 'CANCELLED'; reason: 'FINAL_TIE' | 'ACTOR_DID_NOT_RESELECT' | 'TARGET_RECEIVE_LIMIT'; refundItem: boolean; refundAttempt: boolean; fees: Fees }
  | { status: 'SETTLED' | 'TIMED_OUT'; fees: Fees }

const noFees: Fees = { actorDelta: 0, targetDelta: 0, subsidy: 0 }
const fees = ({actorDelta, targetDelta, subsidy}: Fees): Fees => ({ actorDelta, targetDelta, subsidy })
export function resolveChallenge(state: ChallengeState, now: Date, draw?: (max: number) => number): ChallengeResolution {
  const expired = now >= state.expiresAt
  if (!expired && (!state.actorChoice || !state.targetChoice)) return { status: 'WAITING' }
  if (state.kind === 'TRUST') {
    if (!isTrust(state.actorChoice) || (state.targetChoice !== null && !isTrust(state.targetChoice))) {
      throw new ShunChallengeStateError('INVALID_CHOICE')
    }
    const outcome = resolveShunTrust(state.actorChoice, state.targetChoice)
    return { status: outcome.status, fees: fees(outcome) }
  }
  if (state.targetChoice === null && expired) {
    const rule = SHUN_EXCLUSIVE_RULES.guess
    return { status: 'TIMED_OUT', fees: { actorDelta: rule.base + rule.subsidy, targetDelta: -rule.base, subsidy: rule.subsidy } }
  }
  if (state.actorChoice === null && expired && state.round > 1) {
    return { status: 'CANCELLED', reason: 'ACTOR_DID_NOT_RESELECT', refundItem: true, refundAttempt: true, fees: noFees }
  }
  if (!isGuess(state.actorChoice) || !isGuess(state.targetChoice)) throw new ShunChallengeStateError('INVALID_CHOICE')
  const outcome = resolveShunGuess(state.actorChoice, state.targetChoice, state.round - 1, draw)
  if (outcome.status === 'RESELECT' && !expired) return { status: 'RESELECT', round: state.round + 1 }
  if (outcome.status === 'REFUND_TIE' || outcome.status === 'RESELECT') {
    return { status: 'CANCELLED', reason: 'FINAL_TIE', refundItem: true, refundAttempt: true, fees: noFees }
  }
  if (!('actorDelta' in outcome)) throw new ShunChallengeStateError('INVALID_CHOICE')
  return { status: outcome.status, fees: fees(outcome) }
}

export function escrowRelease(kind: ChallengeKind, delta: Fees) {
  const held = challengeHold(kind)
  if (![delta.actorDelta, delta.targetDelta, delta.subsidy].every(Number.isSafeInteger)
    || delta.subsidy < 0 || delta.actorDelta + delta.targetDelta !== delta.subsidy
    || delta.actorDelta < -held.actor || delta.targetDelta < -held.target) throw new RangeError('INVALID_SHUN_CHALLENGE_SETTLEMENT')
  return { actor: held.actor + delta.actorDelta, target: held.target + delta.targetDelta }
}

export function challengeChoicesForViewer(state: ChallengeState, seat: ChallengeSeat, complete: boolean) {
  const viewerChoice = seat === 'actor' ? state.actorChoice : state.targetChoice
  const peerChoice = seat === 'actor' ? state.targetChoice : state.actorChoice
  return { viewerChoice, ...(complete ? { peerChoice } : {}) }
}
export function effectiveShunChallengeDeadline(createdAt: Date, expiresAt: Date) {
  return expiresAt.getTime() === legacyShunChallengeDeadline(createdAt).getTime()
    ? shunChallengeDeadline(createdAt) : expiresAt
}
