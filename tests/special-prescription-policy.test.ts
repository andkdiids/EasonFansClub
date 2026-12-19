import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateSpecialCost, parseSpecialPrescription, pickSpecialFee, pickSpecialSongId, validateSpecialDate } from '../lib/special-prescription-policy'

const base = { dateKey: '2027-07-27', name: 'Synthetic', enabled: true }
test('validates calendar, independent modes, exact dedupe, and rejects zero fees', () => {
  assert.throws(() => validateSpecialDate('2027-02-29'), /INVALID_DATE/)
  assert.equal(validateSpecialDate('2028-02-29'), '2028-02-29')
  for (const [songMode, songIds] of [['DEFAULT', []], ['SINGLE', ['a']], ['POOL', ['a', 'b']]] as const) {
    for (const feeMode of ['DEFAULT', 'FIXED', 'RANGE'] as const) {
      const parsed = parseSpecialPrescription({ ...base, songMode, songIds, feeMode, minimum: 27, maximum: 187 })
      assert.equal(parsed.songMode, songMode)
      assert.equal(parsed.feeMode, feeMode)
    }
  }
  assert.throws(() => parseSpecialPrescription({ ...base, songMode: 'POOL', songIds: ['a', 'a'], feeMode: 'DEFAULT' }), /DUPLICATE_SONG/)
  assert.throws(() => parseSpecialPrescription({ ...base, songMode: 'DEFAULT', feeMode: 'FIXED', minimum: 0 }), /INVALID_FEE_AMOUNT/)
  assert.throws(() => parseSpecialPrescription({ ...base, songMode: 'DEFAULT', feeMode: 'RANGE', minimum: 74, maximum: 27 }), /INVALID_FEE_RANGE/)
})
test('pool and fee uniform intervals include the endpoints, with no forced balancing', () => {
  const ids = ['version-a', 'version-b', 'version-c']
  assert.deepEqual(ids.map((_, i) => pickSpecialSongId(ids, (n) => { assert.equal(n, 3); return i })), ids)
  assert.equal(pickSpecialSongId(['one'], () => { throw Error('unexpected RNG') }), 'one')
  const config = { feeMode: 'RANGE' as const, minimum: 27, maximum: 29 }
  assert.deepEqual([0, 1, 2].map((i) => pickSpecialFee(config, () => 7, (n) => { assert.equal(n, 3); return i })), [27, 28, 29])
  assert.deepEqual(estimateSpecialCost(config, 100), { expected: 2800, min: 2700, max: 2900 })
  assert.equal(pickSpecialFee({ feeMode: 'DEFAULT', minimum: null, maximum: null }, () => 9, () => 0), 9)
})
