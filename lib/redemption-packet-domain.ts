import { randomInt } from 'node:crypto'

export function packetBudgetValid(total: number, slots: number, min: number, max: number) {
  return [total, slots, min, max].every(Number.isSafeInteger)
    && slots > 0 && slots <= 100000 && min > 0 && max >= min && total <= 2147483647
    && min * slots <= total && total <= max * slots
}

export function packetDraw(total: number, slots: number, min: number, max: number, draw: (min: number, max: number) => number = randomInt) {
  if (!packetBudgetValid(total, slots, min, max)) throw new RangeError('INVALID_PACKET_BUDGET')
  const lower = Math.max(min, total - (slots - 1) * max)
  const upper = Math.min(max, total - (slots - 1) * min)
  return draw(lower, upper + 1)
}

// Build the budget-constrained amounts, then use an independent uniform
// permutation so the distribution of a share does not depend on arrival order.
export function createShuffledPacketAmounts(total: number, slots: number, min: number, max: number, draw: (min: number, max: number) => number = randomInt) {
  if (!packetBudgetValid(total, slots, min, max)) throw new RangeError('INVALID_PACKET_BUDGET')
  const amounts: number[] = []
  let remaining = total
  for (let left = slots; left > 0; left--) {
    const amount = packetDraw(remaining, left, min, max, draw)
    amounts.push(amount)
    remaining -= amount
  }
  for (let i = amounts.length - 1; i > 0; i--) {
    const j = draw(0, i + 1)
    const last = amounts[i]
    amounts[i] = amounts[j]
    amounts[j] = last
  }
  return amounts
}

export const packetNoExpiryTimestamp = Date.UTC(9999, 11, 31, 0, 0, 0)

export function canEndPacketEarly(packet: Parameters<typeof packetState>[0], now: Date) {
  const state = packetState(packet, now)
  return packet.status === 'ACTIVE' && (state === 'ACTIVE' || state === 'SCHEDULED')
}

export function packetState(packet: { status: string; startsAt: Date; endsAt: Date; claimedSlots: number; totalSlots: number }, now: Date) {
  if (packet.status === 'DRAFT' || packet.status === 'COMBINED_DRAFT') return 'DRAFT'
  if (packet.status === 'CANCELLED') return 'CANCELLED'
  if (packet.status === 'ENDED' || now >= packet.endsAt) return 'ENDED'
  if (now < packet.startsAt) return 'SCHEDULED'
  if (packet.claimedSlots >= packet.totalSlots) return 'SOLD_OUT'
  return 'ACTIVE'
}
