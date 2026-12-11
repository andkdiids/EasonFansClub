export const SHUN_DEADLINE_BATCH = 25
const maxDelayMs = 30 * 60_000

export function shunChallengeRetryAt(now: Date, previousAttempts: number) {
  if (!Number.isInteger(previousAttempts) || previousAttempts < 0) throw new RangeError('SHUN_RETRY_COUNT_INVALID')
  return new Date(now.getTime() + Math.min(maxDelayMs, 60_000 * 2 ** Math.min(5, previousAttempts)))
}
