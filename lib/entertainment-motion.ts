import type { DuelMatchResult } from '@/lib/guess-song-duel-protocol'

/** A match-wide grant must not be displayed as the other player's balance credit. */
export function confirmedDuelCredit(result: DuelMatchResult, viewerId: string) {
  return result.status === 'FINISHED'
    && !result.isDraw
    && result.winnerId === viewerId
    && result.reward.granted
    && Number.isSafeInteger(result.reward.amount)
    && result.reward.amount > 0
    ? result.reward.amount
    : 0
}

export function confirmedGameCombo(correct: boolean, streak: number | null | undefined) {
  return correct && typeof streak === 'number' && Number.isSafeInteger(streak) && streak >= 2 ? streak : null
}
