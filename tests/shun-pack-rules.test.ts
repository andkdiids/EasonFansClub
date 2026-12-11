import { shunPackWeek } from '../lib/shun-pack-week'
import assert from 'node:assert/strict'
import test from 'node:test'
import { SHUN_ITEM_CATALOG } from '../lib/shun-item-rules'
import { DEFAULT_SHUN_PACK, SHUN_PACK_CODES, SHUN_PACK_EXCLUSIVE_ITEMS, drawShunPack, isValidShunPackConfig,
  resolveShunGuess, resolveShunTrust, drawShunDefense, type GuessChoice } from '../lib/shun-pack-rules'

test('11 awards, four guaranteed, exact ticket coverage for all ten items without changing the free pool', () => {
  assert.equal(Object.keys(SHUN_ITEM_CATALOG).length, 7)
  const counts = new Map<string, number>()
  for (let roll = 0; roll < 100; roll++) {
    let draws = 0
    const result = drawShunPack(DEFAULT_SHUN_PACK, (bound) => {
      assert.equal(bound, 100)
      draws++
      return roll
    })
    assert.equal(draws, 7)
    const items = new Map(result.map(({code, quantity}) => [code, quantity]))
    assert.equal(result.reduce((n, item) => n + item.quantity, 0), 11)
    for (const code of SHUN_PACK_CODES) {
      const floor = (DEFAULT_SHUN_PACK.guaranteed as Partial<Record<typeof code, number>>)[code] ?? 0
      const extra = (items.get(code) ?? 0) - floor
      assert.ok(extra >= 0)
      counts.set(code, (counts.get(code) ?? 0) + extra)
    }
  }
  assert.equal(SHUN_PACK_CODES.length, 10)
  for (const code of SHUN_PACK_CODES) assert.equal(counts.get(code), DEFAULT_SHUN_PACK.weights[code] * 7)
  assert.ok(Object.keys(SHUN_PACK_EXCLUSIVE_ITEMS).every((code) => !(code in SHUN_ITEM_CATALOG)))
})

test('validated configurations reject malformed totals, weights and item codes', () => {
  assert.ok(isValidShunPackConfig(DEFAULT_SHUN_PACK))
  assert.equal(isValidShunPackConfig({ ...DEFAULT_SHUN_PACK, randomCount: 8 }), false)
  assert.equal(isValidShunPackConfig({ ...DEFAULT_SHUN_PACK, weights: { ...DEFAULT_SHUN_PACK.weights, TRUST: 8 } }), false)
  assert.equal(isValidShunPackConfig({ ...DEFAULT_SHUN_PACK, guaranteed: { FAKE: 4 } }), false)
  assert.throws(() => drawShunPack(DEFAULT_SHUN_PACK, () => 100), /INVALID_SHUN_DRAW/)
})

test('large deterministic sample matches the configured distribution', () => {
  let state = 0x853de93
  const draw = (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * max)
  }
  const counts = new Map<string, number>()
  for (let pack = 0; pack < 20_000; pack++) {
    for (const {code, quantity} of drawShunPack(DEFAULT_SHUN_PACK, draw)) {
      const guaranteed = (DEFAULT_SHUN_PACK.guaranteed as Partial<Record<typeof code, number>>)[code] ?? 0
      counts.set(code, (counts.get(code) ?? 0) + quantity - guaranteed)
    }
  }
  for (const code of SHUN_PACK_CODES) {
    const percent = (counts.get(code) ?? 0) * 100 / 140_000
    assert.ok(Math.abs(percent - DEFAULT_SHUN_PACK.weights[code]) < 0.5, code)
  }
})

test('all nine guess combinations, repeat tie refund, and midnight attacker victory', () => {
  const choices = ['SCISSORS', 'ROCK', 'PAPER'] as const
  const expected = [
    ['RESELECT', 'TARGET', 'ACTOR'], ['ACTOR', 'RESELECT', 'TARGET'], ['TARGET', 'ACTOR', 'RESELECT'],
  ]
  for (const [a, actor] of choices.entries()) for (const [b, target] of choices.entries()) {
    const result = resolveShunGuess(actor, target, 0, () => 4)
    assert.equal('winner' in result ? result.winner : result.status, expected[a][b])
    if ('winner' in result && result.winner === 'TARGET') assert.deepEqual(result,
      { status: 'SETTLED', winner: 'TARGET', actorDelta: -3, targetDelta: 5, subsidy: 2 })
  }
  assert.deepEqual(resolveShunGuess('ROCK', 'ROCK', 1), { status: 'REFUND_TIE' })
  for (const c of choices) assert.deepEqual(resolveShunGuess(c, null, 0),
    { status: 'TIMED_OUT', winner: 'ACTOR', actorDelta: 14, targetDelta: -7, subsidy: 7 })
})

test('reversal cap and fee conservation across all seven tickets', () => {
  for (let roll = 0; roll < 7; roll++) {
    const result = resolveShunGuess('ROCK' satisfies GuessChoice, 'PAPER', 0, () => roll)
    assert.ok('winner' in result)
    assert.equal(result.actorDelta + result.targetDelta, result.subsidy)
    assert.equal(result.targetDelta, roll + 1)
    assert.equal(drawShunDefense(2, () => roll), Math.min(roll + 1, 2))
  }
  assert.equal(drawShunDefense(0, () => 6), 0)
})

test('all trust selections and both timeout branches', () => {
  assert.deepEqual(resolveShunTrust('SPLIT', 'SPLIT'), { status: 'SETTLED', actorDelta: 7, targetDelta: 7, subsidy: 14 })
  assert.deepEqual(resolveShunTrust('KEEP', 'SPLIT'), { status: 'SETTLED', actorDelta: 7, targetDelta: -7, subsidy: 0 })
  assert.deepEqual(resolveShunTrust('SPLIT', 'KEEP'), { status: 'SETTLED', actorDelta: -7, targetDelta: 7, subsidy: 0 })
  assert.deepEqual(resolveShunTrust('KEEP', 'KEEP'), { status: 'SETTLED', actorDelta: 0, targetDelta: 0, subsidy: 0 })
  for (const c of ['SPLIT', 'KEEP'] as const) assert.deepEqual(resolveShunTrust(c, null),
    { status: 'TIMED_OUT', actorDelta: 7, targetDelta: -7, subsidy: 0 })
})


test('pack week shares Shanghai Monday midnight and handles year boundaries', () => {
  for (const [time, key] of [
    ['2026-12-13T15:59:59.999Z', '2026-12-07'],
    ['2026-12-13T16:00:00.000Z', '2026-12-14'],
    ['2026-12-31T16:00:00.000Z', '2026-12-28'],
  ]) {
    const now = new Date(time)
    const range = shunPackWeek(now)
    assert.equal(range.weekKey, key)
    assert.ok(range.start <= now && now < range.end)
  }
  assert.equal(DEFAULT_SHUN_PACK.weeklyLimit, 3)
  assert.equal(isValidShunPackConfig({ ...DEFAULT_SHUN_PACK, weeklyLimit: 0 }), false)
  assert.equal(isValidShunPackConfig({ ...DEFAULT_SHUN_PACK, weeklyLimit: 4 }), true)
})
