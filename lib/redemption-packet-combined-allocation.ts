import { randomInt } from 'node:crypto'
import { generatePacketAllocation, validatePacketAllocation, type PacketAllocationMode } from './redemption-packet-allocation'

const maxInt = 2_147_483_647
export type CombinedPacketGroupAllocation = {
  key: string
  count: number
  points: 'RANDOM' | number
  lucky: boolean
}
export type CombinedPacketAllocation = {
  totalSlots: number
  budget: number
  random?: { min: number; max: number; mode: PacketAllocationMode }
  groups: readonly CombinedPacketGroupAllocation[]
}
type Draw = (min: number, maxExclusive: number) => number

function natural(value: number, limit = maxInt) {
  return Number.isSafeInteger(value) && value >= 0 && value <= limit
}

// This validates only allocation. The publish service must also validate each
// immutable reward snapshot and ownership fallback before persisting the pool.
export function planCombinedPacket(input: CombinedPacketAllocation) {
  const { totalSlots, budget, groups, random } = input
  if (!natural(totalSlots, 100_000) || totalSlots < 1 || !natural(budget)) {
    throw new RangeError('红包总份数或挂号费总额无效。')
  }
  const seen = new Set<string>()
  let configured = 0, fixedBudget = 0, randomCount = 0, luckyCount = 0
  for (const group of groups) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(group.key) || seen.has(group.key) ||
        !natural(group.count, totalSlots) || group.count < 1 ||
        (group.points !== 'RANDOM' && !natural(group.points)) ||
        typeof group.lucky !== 'boolean') {
      throw new RangeError('奖励组编号、份数或单份挂号费无效。')
    }
    seen.add(group.key)
    configured += group.count
    if (configured > totalSlots) throw new RangeError('奖励组份数超过红包总份数。')
    if (group.lucky) luckyCount += group.count
    if (group.points === 'RANDOM') randomCount += group.count
    else fixedBudget += group.count * group.points
  }
  if (configured !== totalSlots) throw new RangeError('奖励组份数之和必须等于红包总份数。')
  const randomBudget = budget - fixedBudget
  if (!randomCount) {
    if (randomBudget !== 0) throw new RangeError('各组固定挂号费合计必须等于红包总额。')
  } else {
    if (!random) throw new RangeError('请设置随机挂号费范围与分配方式。')
    const issue = validatePacketAllocation(randomBudget, randomCount, random.min, random.max, random.mode)
    if (issue) throw new RangeError(issue)
  }
  return { configured, fixedBudget, randomBudget, randomCount, luckyCount }
}

// Group positions and the random amounts use separate shuffle operations.
// The result is server-only and must never be serialized as a preview.
export function generateCombinedPacketPool(input: CombinedPacketAllocation, draw: Draw = randomInt) {
  const plan = planCombinedPacket(input)
  const order = input.groups.flatMap(group => Array<CombinedPacketGroupAllocation>(group.count).fill(group))
  for (let i = order.length - 1; i > 0; i--) {
    const j = draw(0, i + 1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const config = input.random
  const amounts = config && plan.randomCount
    ? generatePacketAllocation(plan.randomBudget, plan.randomCount, config.min, config.max, config.mode, draw) : []
  let next = 0
  return order.map(group => ({
    groupKey: group.key,
    amount: group.points === 'RANDOM' ? amounts[next++] : group.points,
    lucky: group.lucky,
  }))
}
