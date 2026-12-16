import { randomInt } from 'node:crypto'

export type PacketAllocationMode = 'UNIFORM' | 'VARIED'
type Draw = (min: number, maxExclusive: number) => number

export function validatePacketAllocation(total: number, slots: number, min: number, max: number, mode: PacketAllocationMode): string | null {
  if (![total, slots, min, max].every(Number.isSafeInteger) || slots < 1 || slots > 100_000 || min < 1 || min > max || max > 2_147_483_647 || total > 2_147_483_647) return '请检查红包总额、份数和金额范围，所有数值应为有效整数。'
  if (mode !== 'UNIFORM' && mode !== 'VARIED') return '请选择有效的随机分配模式。'
  if (total < min * slots || total > max * slots) return '总额必须介于最低金额×份数和最高金额×份数之间。'
  if (mode === 'UNIFORM' && slots === 1 && min !== max) return '区间等概率至少需要两份；单份请使用固定金额。'
  if (mode === 'UNIFORM' && 2 * total !== (min + max) * slots) {
    const required = (min + max) * slots / 2
    if (Number.isInteger(required) && required <= 2_147_483_647) return '区间等概率：按当前份数和区间，总额须为 ' + required + '；想保留自己填写的总额，请选「拼手气」。'
    return '区间等概率无法按当前份数和区间分配。可选「拼手气」，或调整份数或区间。'
  }
  return null
}

export function feasiblePacketAmountRange(total: number, slots: number, min: number, max: number) {
  return { min:Math.max(min,total-(slots-1)*max), max:Math.min(max,total-(slots-1)*min) }
}

function shuffle(amounts: number[], draw: Draw) {
  for (let i = amounts.length - 1; i > 0; i--) {
    const j = draw(0, i + 1)
    const tmp = amounts[i]
    amounts[i] = amounts[j]
    amounts[j] = tmp
  }
}

// Draw a uniform weak composition using uniformly chosen separator positions.
// Floyd's sampling uses exactly count - 1 secure draws and never expands the
// budget into individual units. Reject out-of-range compositions, not amounts.
function drawBoundedComposition(extra: number, count: number, capacity: number, draw: Draw): number[] | null {
  const span = extra + count - 1
  const bars = new Set<number>()
  for (let end = extra; end < span; end++) {
    const candidate = draw(0, end + 1)
    bars.add(bars.has(candidate) ? end : candidate)
  }
  const ordered = [...bars].sort((a, b) => a - b)
  const parts: number[] = []
  let previous = -1
  for (const bar of ordered) {
    const part = bar - previous - 1
    if (part > capacity) return null
    parts.push(part)
    previous = bar
  }
  const last = span - previous - 1
  if (last > capacity) return null
  parts.push(last)
  return parts
}

// Retain the original sampler solely for recovering an older pool whose
// persisted plan does not match its remaining budget; untouched pools stay untouched.
function drawLegacyVaried(total: number, slots: number, min: number, max: number, draw: Draw) {
  // A budget-conserving starting point, mixed before any amount is assigned.
  // A small fraction of pools reserve one genuine draw over the entire
  // feasible interval. This gives each feasible integer nonzero probability,
  // even if six mixing rounds would not reach an extremely distant value.
  const feasible = feasiblePacketAmountRange(total,slots,min,max)
  const tail = draw(0,32) === 0 ? draw(feasible.min,feasible.max+1) : null
  const restCount = slots - (tail === null ? 0 : 1)
  const restBudget = total - (tail ?? 0)
  const floor = Math.floor(restBudget / restCount)
  const remainder = restBudget % restCount
  const amounts = Array.from({ length: restCount }, (_, i) => floor + (i < remainder ? 1 : 0))
  for (let round = 0; round < 6; round++) {
    shuffle(amounts, draw)
    for (let i = 0; i + 1 < amounts.length; i += 2) {
      const pair = amounts[i] + amounts[i + 1]
      const low = Math.max(min, pair - max)
      const high = Math.min(max, pair - min)
      if (low === high) continue
      // Mostly triangular: fewer endpoint amounts, with a wider tail on one in five pairs.
      const first = draw(0, 5) === 0
        ? draw(low, high + 1)
        : Math.floor((draw(low, high + 1) + draw(low, high + 1) + draw(0, 2)) / 2)
      amounts[i] = first
      amounts[i + 1] = pair - first
    }
  }
  if (tail !== null) amounts.push(tail)
  return amounts
}

function drawVaried(total: number, slots: number, min: number, max: number, draw: Draw) {
  const capacity = max - min
  const lowerBudget = total - min * slots
  const upperBudget = max * slots - total
  const reflected = upperBudget < lowerBudget
  const extra = reflected ? upperBudget : lowerBudget
  if (extra === 0) return Array<number>(slots).fill(reflected ? max : min)

  // Broad ranges commonly accept a uniform composition on the first try.
  // For tight ranges, bound total work rather than repeatedly sampling rare events.
  const attempts = Math.min(24, Math.max(1, Math.floor(160_000 / slots)))
  let parts: number[] | null = null
  for (let attempt = 0; attempt < attempts && parts === null; attempt++) {
    parts = drawBoundedComposition(extra, slots, capacity, draw)
  }
  if (parts === null) {
    // Dense case: start from random feasible cuts, not an even split. Every
    // legal vector is reachable. Redistribute random pairs uniformly over
    // their full legal range; never clamp a sampled value to an endpoint.
    // This bounded fallback is not claimed to be uniform over all vectors.
    parts = []
    let remaining = extra
    for (let i = 0; i < slots - 1; i++) {
      const low = Math.max(0, remaining - (slots - i - 1) * capacity)
      const high = Math.min(capacity, remaining)
      const amount = low === high ? low : draw(low, high + 1)
      parts.push(amount)
      remaining -= amount
    }
    parts.push(remaining)
    for (let round = 0; round < 12; round++) {
      shuffle(parts, draw)
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const pair = parts[i] + parts[i + 1]
        const low = Math.max(0, pair - capacity)
        const high = Math.min(capacity, pair)
        if (low === high) continue
        const part = draw(low, high + 1)
        parts[i] = part
        parts[i + 1] = pair - part
      }
    }
  }
  return parts.map(part => reflected ? max - part : min + part)
}

export function generatePacketAllocation(total: number, slots: number, min: number, max: number, mode: PacketAllocationMode, draw: Draw = randomInt, legacyVaried = false): number[] {
  const validation = validatePacketAllocation(total, slots, min, max, mode)
  if (validation) throw new RangeError(validation)
  if (min === max || slots === 1) return Array<number>(slots).fill(total / slots)
  let amounts: number[]
  if (mode === 'UNIFORM') {
    amounts = []
    if (slots % 2) {
      // For i uniform on 0..2m, each coordinate below is a permutation of 0..2m.
      const m = (max - min) / 2
      const i = draw(0, 2 * m + 1)
      const j = (i + m) % (2 * m + 1)
      amounts.push(min + i, min + j, min + 3 * m - i - j)
    }
    while (amounts.length < slots) {
      const first = draw(min, max + 1)
      amounts.push(first, min + max - first)
    }
  } else {
    amounts = legacyVaried ? drawLegacyVaried(total, slots, min, max, draw) : drawVaried(total, slots, min, max, draw)
  }
  shuffle(amounts, draw)
  return amounts
}
