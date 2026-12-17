import { planCombinedPacket, type CombinedPacketAllocation, type CombinedPacketGroupAllocation } from './redemption-packet-combined-allocation'

import { isFreeShunItemCode } from './shun-item-rules'

type OwnershipPolicy = 'SKIP_ALREADY_OWNED'
export type CombinedPacketBonus =
  | { type: 'BADGE'; badgeId: string; ifOwned: OwnershipPolicy }
  | { type: 'AVATAR_FRAME'; frameId: string; ifOwned: OwnershipPolicy }
  | { type: 'SHUN_ITEM'; code: string; quantity: number }
type CombinedPacketGroup = CombinedPacketGroupAllocation & { name: string; bonuses: CombinedPacketBonus[] }
export type CombinedPacketConfig = Omit<CombinedPacketAllocation, 'groups'> & { groups: CombinedPacketGroup[] }

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('请检查组合奖励配置。')
  return value as Record<string, unknown>
}
function str(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new RangeError('请检查奖励组名称或奖励编号。')
  return value.trim()
}
function int(value: unknown, min: number, max = 2_147_483_647) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError('请检查红包份数或奖励数量。')
  }
  return value
}

function parseBonus(raw: unknown): CombinedPacketBonus {
  const item = record(raw)
  if (item.type === 'SHUN_ITEM') {
    const code = str(item.code, 40)
    if (!isFreeShunItemCode(code)) throw new RangeError('请选择允许直接发放的道具。')
    return { type: item.type, code, quantity: int(item.quantity, 1, 20) }
  }
  if (item.type !== 'BADGE' && item.type !== 'AVATAR_FRAME') throw new RangeError('请选择支持的奖励类型。')
  // No implicit conversion to points: it would change the configured budget.
  if (item.ifOwned !== 'SKIP_ALREADY_OWNED') throw new RangeError('请为不可重复领取的奖励设置已拥有处理方式。')
  return item.type === 'BADGE'
    ? { type: item.type, badgeId: str(item.badgeId, 191), ifOwned: item.ifOwned }
    : { type: item.type, frameId: str(item.frameId, 191), ifOwned: item.ifOwned }
}

export function parseCombinedPacketConfig(raw: unknown, totalSlots: number): CombinedPacketConfig {
  const value = record(raw)
  if (!Array.isArray(value.groups) || !value.groups.length || value.groups.length > totalSlots) {
    throw new RangeError('请至少配置一个有效的奖励组。')
  }
  const groups: CombinedPacketGroup[] = value.groups.map(rawGroup => {
    const group = record(rawGroup)
    if (!Array.isArray(group.bonuses) || typeof group.lucky !== 'boolean') throw new RangeError('请检查奖励及手气王设置。')
    const points = group.points === 'RANDOM' ? group.points : int(group.points, 0)
    if (group.bonuses.length > 16) throw new RangeError('每组最多配置 16 项额外奖励。')
    const bonuses = group.bonuses.map((bonus: unknown) => parseBonus(bonus))
    if (bonuses.reduce((sum,bonus)=>sum+(bonus.type==='SHUN_ITEM'?bonus.quantity:0),0)>20) {
      throw new RangeError('每份红包最多发放 20 个顺大师道具。')
    }
    if (points === 0 && !bonuses.length) throw new RangeError('每组至少配置一种奖励。')
    const items = new Set<string>()
    for (const bonus of bonuses) {
      const id = bonus.type === 'BADGE' ? bonus.badgeId : bonus.type === 'AVATAR_FRAME' ? bonus.frameId : bonus.code
      const key = bonus.type + ':' + id
      if (items.has(key)) throw new RangeError('同一个奖励组不能重复配置同一件奖品。')
      items.add(key)
    }
    return { key: str(group.key, 64), name: str(group.name, 120), count: int(group.count, 1, totalSlots), lucky: group.lucky, points, bonuses }
  })
  const randomConfig = value.random == null ? null : record(value.random)
  let random: CombinedPacketConfig['random']
  if (randomConfig) {
    const { mode } = randomConfig
    if (mode !== 'UNIFORM' && mode !== 'VARIED') throw new RangeError('请选择有效的随机分配方式。')
    random = { mode, min: int(randomConfig.min, 1), max: int(randomConfig.max, 1) }
  }
  const config: CombinedPacketConfig = { totalSlots, budget: int(value.budget, 0), groups, ...(random ? { random } : {}) }
  planCombinedPacket(config)
  return config
}
