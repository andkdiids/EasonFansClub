import { randomInt } from 'node:crypto'
import { SHUN_ITEM_CATALOG } from './shun-item-rules'

export const SHUN_PACK_EXCLUSIVE_ITEMS = {
  GUESS_AFFECTION: { name: '猜情寻', rarity: '专属' },
  TRUST: { name: '信任', rarity: '专属' },
  SORRY_THANK_YOU: { name: '对不起，谢谢', rarity: '专属' },
} as const

export const SHUN_PACK_CATALOG = { ...SHUN_ITEM_CATALOG, ...SHUN_PACK_EXCLUSIVE_ITEMS }
export type ShunPackCode = keyof typeof SHUN_PACK_CATALOG
export const SHUN_PACK_CODES = Object.freeze(Object.keys(SHUN_PACK_CATALOG) as ShunPackCode[])
export type ShunPackConfig = Readonly<{
  name: string
  price: number
  enabled: boolean
  total: number
  randomCount: number
  weeklyLimit?: number
  guaranteed: Readonly<Partial<Record<ShunPackCode, number>>>
  weights: Readonly<Record<ShunPackCode, number>>
}>

export const DEFAULT_SHUN_PACK = {
  name: '顺手随机道具包',
  price: 74,
  enabled: false, // Explicit opt-in after deployment gates.
  total: 11,
  randomCount: 7,
  weeklyLimit: 3,
  guaranteed: { GUESS_AFFECTION: 1, TRUST: 1, TARGET_FRIEND: 1, DOUBLE_AMOUNT: 1 },
  weights: { EXTRA_ATTEMPT: 15, FRIEND_GIFT: 15, EXTRA_SUSPECT: 13, REVENGE: 13, TARGET_FRIEND: 10,
    DOUBLE_AMOUNT: 10, RETRY_CAPTURE: 6, GUESS_AFFECTION: 7, TRUST: 7, SORRY_THANK_YOU: 4 },
} as const satisfies ShunPackConfig

const itemCodes: ReadonlySet<string> = new Set(SHUN_PACK_CODES)
const boundedInt = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max
const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

export function isValidShunPackConfig(value: unknown): value is ShunPackConfig {
  if (!isObject(value)) return false
  const { name, price, enabled, total, randomCount, weeklyLimit, guaranteed, weights } = value
  if (typeof name !== 'string' || !name.trim() || name.length > 64 || typeof enabled !== 'boolean'
    || !boundedInt(price, 1, 1_000_000) || !boundedInt(total, 1, 100) || !boundedInt(randomCount, 0, total)
    || (weeklyLimit !== undefined && !boundedInt(weeklyLimit, 1, 100)) || !isObject(guaranteed) || !isObject(weights)) return false
  const entries = Object.entries(weights)
  if (entries.length !== SHUN_PACK_CODES.length
    || !entries.every(([key, count]) => itemCodes.has(key) && boundedInt(count, 0, 100))
    || entries.reduce((sum, [, count]) => sum + Number(count), 0) !== 100) return false
  const guarantees = Object.entries(guaranteed)
  return guarantees.every(([key, count]) => itemCodes.has(key) && boundedInt(count, 0, total))
    && guarantees.reduce((sum, [, count]) => sum + Number(count), 0) + randomCount === total
}

function ticket(max: number, draw: (max: number) => number) {
  const n = draw(max)
  if (!boundedInt(n, 0, max - 1)) throw new RangeError('INVALID_SHUN_DRAW')
  return n
}

export function drawShunPack(config: ShunPackConfig, draw: (max: number) => number = randomInt) {
  if (!isValidShunPackConfig(config)) throw new Error('INVALID_SHUN_PACK_CONFIG')
  const counts = new Map<ShunPackCode, number>()
  for (const code of SHUN_PACK_CODES) {
    const amount = config.guaranteed[code] ?? 0
    if (amount) counts.set(code, amount)
  }
  const buckets = SHUN_PACK_CODES.map((code) => [code, config.weights[code]] as const)
  for (let i = 0; i < config.randomCount; i += 1) {
    let roll = ticket(100, draw)
    for (const [code, weight] of buckets) {
      roll -= weight
      if (roll >= 0) continue
      counts.set(code, (counts.get(code) ?? 0) + 1)
      break
    }
  }
  return SHUN_PACK_CODES.flatMap((code) => {
    const quantity = counts.get(code)
    return quantity ? [{ code, quantity }] : []
  })
}

export const SHUN_EXCLUSIVE_RULES = {
  guess: { deadline: 'NEXT_SHANGHAI_MIDNIGHT', maxTies: 2, base: 7, subsidy: 7, reverseMax: 7,
    timeoutWinner: 'actor', finalTieRefund: true },
  trust: { deadline: 'NEXT_SHANGHAI_MIDNIGHT', stake: 7, timeoutWinner: 'actor' },
  defense: { reverseMax: 7, triggers: ['NORMAL', 'EXTRA_ATTEMPT', 'TARGET_FRIEND', 'DOUBLE_AMOUNT', 'EXTRA_SUSPECT'] },
} as const

export type GuessChoice = 'SCISSORS' | 'ROCK' | 'PAPER'
export type TrustChoice = 'SPLIT' | 'KEEP'
const winsAgainst: Record<GuessChoice, GuessChoice> = { SCISSORS: 'PAPER', PAPER: 'ROCK', ROCK: 'SCISSORS' }
const transfer = (actorDelta: number, targetDelta: number, subsidy: number) => ({ actorDelta, targetDelta, subsidy })

export function resolveShunGuess(actor: GuessChoice, target: GuessChoice | null, tiesBefore: number,
  draw: (max: number) => number = randomInt) {
  const rule = SHUN_EXCLUSIVE_RULES.guess
  if (!boundedInt(tiesBefore, 0, rule.maxTies - 1)) throw new RangeError('INVALID_SHUN_TIE_COUNT')
  if (target === actor) {
    return { status: tiesBefore + 1 < rule.maxTies ? 'RESELECT' : 'REFUND_TIE' } as const
  }
  if (target === null || winsAgainst[actor] === target) {
    return { status: target === null ? 'TIMED_OUT' : 'SETTLED', winner: 'ACTOR',
      ...transfer(rule.base + rule.subsidy, -rule.base, rule.subsidy) } as const
  }
  const amount = ticket(rule.reverseMax, draw) + 1
  const actorCost = Math.ceil(amount / 2)
  return { status: 'SETTLED', winner: 'TARGET', ...transfer(-actorCost, amount, amount - actorCost) } as const
}

export function resolveShunTrust(actor: TrustChoice, target: TrustChoice | null) {
  const { stake } = SHUN_EXCLUSIVE_RULES.trust
  if (target === null) return { status: 'TIMED_OUT', ...transfer(stake, -stake, 0) } as const
  if (actor === target) return { status: 'SETTLED',
    ...(actor === 'SPLIT' ? transfer(stake, stake, stake * 2) : transfer(0, 0, 0)) } as const
  return { status: 'SETTLED', ...(actor === 'KEEP' ? transfer(stake, -stake, 0) : transfer(-stake, stake, 0)) } as const
}

export function drawShunDefense(available: number, draw: (max: number) => number = randomInt) {
  if (!Number.isSafeInteger(available) || available < 0) throw new RangeError('INVALID_AVAILABLE_BALANCE')
  return Math.min(available, ticket(SHUN_EXCLUSIVE_RULES.defense.reverseMax, draw) + 1)
}
