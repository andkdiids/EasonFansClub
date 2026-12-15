import assert from 'node:assert/strict'
import test from 'node:test'
import { badgeSerialAtFreeOffset, formatBadgeCollectionNumber, selectBadgeSerial } from '../lib/badge-serial-policy'

test('sequential skips used and reserved numbers with no array sized to the edition', () => {
  assert.equal(badgeSerialAtFreeOffset([1, 2, 4], 4294967295, 0), 3)
  assert.equal(badgeSerialAtFreeOffset([1, 2, 3], 3, 0), null)
})
test('limited random tickets are mapped bijectively to free numbers', () => {
  const draw = (rank: number) => selectBadgeSerial({total: 8, randomCeiling: 0, blockedAscending: [2, 4, 5, 8], method: 'RANDOM'}, limit => {
    assert.equal(limit, 4)
    return rank
  }).serial
  assert.deepEqual([0, 1, 2, 3].map(draw), [1, 3, 6, 7])
})
test('timed random pool expands, and padding never limits issued numbers', () => {
  const issued = Array.from({length: 100}, (_, index) => index + 1)
  assert.deepEqual(selectBadgeSerial({total: null, randomCeiling: 100, blockedAscending: issued, method: 'RANDOM'}, max => max - 1), {serial: 200, randomCeiling: 200})
  assert.equal(formatBadgeCollectionNumber(727, 5, null), 'No. 00727')
  assert.equal(formatBadgeCollectionNumber(1000, 3, null), 'No. 1000')
  assert.equal(formatBadgeCollectionNumber(27, 3, 727), '027 / 727')
  assert.equal(formatBadgeCollectionNumber(27, 3, 7270), '0027 / 7270')
})
