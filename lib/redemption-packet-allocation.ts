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

export function generatePacketAllocation(total: number, slots: number, min: number, max: number, mode: PacketAllocationMode, draw: Draw = randomInt): number[] {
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
    amounts = Array.from({ length: restCount }, (_, i) => floor + (i < remainder ? 1 : 0))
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
  }
  shuffle(amounts, draw)
  return amounts
}
