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

export function packetState(packet: { status: string; startsAt: Date; endsAt: Date; claimedSlots: number; totalSlots: number }, now: Date) {
  if (packet.status === 'DRAFT') return 'DRAFT'
  if (packet.status === 'CANCELLED') return 'CANCELLED'
  if (packet.status === 'ENDED' || now >= packet.endsAt) return 'ENDED'
  if (now < packet.startsAt) return 'SCHEDULED'
  if (packet.claimedSlots >= packet.totalSlots) return 'SOLD_OUT'
  return 'ACTIVE'
}
