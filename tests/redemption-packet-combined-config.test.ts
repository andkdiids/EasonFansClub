import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCombinedPacketConfig as parse } from '../lib/redemption-packet-combined-config'

const badge = { type: 'BADGE', badgeId: 'badge-1', ifOwned: 'SKIP_ALREADY_OWNED' }
const frame = { type: 'AVATAR_FRAME', frameId: 'frame-1', ifOwned: 'SKIP_ALREADY_OWNED' }
const item = { type: 'SHUN_ITEM', code: 'EXTRA_ATTEMPT', quantity: 2 }
const group = { key: 'bonus', name: '组合红包', count: 2, points: 27, lucky: true, bonuses: [badge, frame, item] }

test('a group can contain different existing reward types with explicit ownership policy', () => {
  const result = parse({ budget: 54, groups: [group] }, 2)
  assert.deepEqual(result.groups[0].bonuses, [badge, frame, item])
  assert.equal(result.budget, 54)
  assert.equal(result.groups[0].count, 2)
})
test('rejects missing duplicate policy, unbudgeted fake conversions and double items', () => {
  for (const bonuses of [[{ ...badge, ifOwned: undefined }], [{ ...frame, ifOwned: 'UNBUDGETED_POINTS' }], [badge, badge]]) {
    assert.throws(() => parse({ budget: 54, groups: [{ ...group, bonuses }] }, 2), RangeError)
  }
  assert.throws(() => parse({ budget: 54, groups: [{ ...group, bonuses: [{ ...item, quantity: 21 }] }] }, 2), RangeError)
})
test('validates funds, group coverage and actual reward content', () => {
  assert.throws(() => parse({ budget: 55, groups: [group] }, 2), RangeError)
  assert.throws(() => parse({ budget: 54, groups: [group] }, 3), RangeError)
  assert.throws(() => parse({ budget: 0, groups: [{ ...group, points: 0, bonuses: [] }] }, 2), RangeError)
})
