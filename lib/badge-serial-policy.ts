import { randomInt } from 'node:crypto'

export const MAX_BADGE_SERIAL = 0xffffffff

/** Select by rank among free slots without constructing a list of all numbers. */
export function badgeSerialAtFreeOffset(blocked: readonly number[], ceiling: number, offset: number): number | null {
  if (!Number.isSafeInteger(ceiling) || ceiling < 1 || ceiling > MAX_BADGE_SERIAL ||
      !Number.isSafeInteger(offset) || offset < 0 || offset >= ceiling) return null
  let candidate = offset + 1
  let previous = 0
  for (const serial of blocked) {
    if (!Number.isSafeInteger(serial) || serial < previous || serial < 1) throw new RangeError('invalid serial set')
    if (serial === previous) continue
    if (serial > candidate) break
    candidate += 1
    previous = serial
  }
  return candidate <= ceiling ? candidate : null
}

type Scan = { total: number | null; randomCeiling: number; blockedAscending: readonly number[]; method: 'SEQUENTIAL' | 'RANDOM' }
export function selectBadgeSerial(input: Scan, random: (limit: number) => number = randomInt) {
  const { total, randomCeiling, blockedAscending, method } = input
  const highest = blockedAscending.at(-1) ?? 0
  if (method === 'SEQUENTIAL') {
    return { serial: badgeSerialAtFreeOffset(blockedAscending, total ?? MAX_BADGE_SERIAL, 0), randomCeiling }
  }
  const minimum = Math.max(100, randomCeiling, highest)
  let ceiling = total ?? Math.min(MAX_BADGE_SERIAL, minimum)
  const countWithin = (bound: number) => {
    let count = 0
    let prior = 0
    for (const slot of blockedAscending) {
      if (!Number.isSafeInteger(slot) || slot < prior || slot < 1 || slot > MAX_BADGE_SERIAL) throw new RangeError('invalid serial set')
      if (slot > bound) break
      if (slot !== prior) count += 1
      prior = slot
    }
    return count
  }
  let free = ceiling - countWithin(ceiling)
  if (total === null && free === 0 && ceiling < MAX_BADGE_SERIAL) {
    ceiling = Math.min(MAX_BADGE_SERIAL, ceiling * 2)
    free = ceiling - countWithin(ceiling)
  }
  return { serial: free > 0 ? badgeSerialAtFreeOffset(blockedAscending, ceiling, random(free)) : null, randomCeiling: total === null ? ceiling : randomCeiling }
}

export function formatBadgeCollectionNumber(serial: number, digits: number, total: number | null) {
  if (!Number.isSafeInteger(serial) || serial < 1 || serial > MAX_BADGE_SERIAL ||
      !Number.isSafeInteger(digits) || digits < 1 || digits > 12 ||
      (total !== null && (!Number.isSafeInteger(total) || total < serial || total > MAX_BADGE_SERIAL))) {
    throw new RangeError('invalid badge serial format')
  }
  const value = String(serial).padStart(Math.max(digits, total === null ? 0 : String(total).length), '0')
  return total === null ? 'No. ' + value : value + ' / ' + total
}
