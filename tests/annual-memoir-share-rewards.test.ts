import test from 'node:test'
import assert from 'node:assert/strict'
import { effectiveMemoirShareRewardTiming, memoirShareRewardReleaseDue } from '../lib/annual-memoir-share-rewards'
const config = { year: 2026, publishedYear: 2026, enabled: true, settlementAt: new Date('2026-12-22T23:59:00+08:00'), annualBadgeId: 'share-medal' }
const immediate = { rewardGrantMode: 'IMMEDIATE', rewardGrantAt: null }
test('formal annual release is held until the configured Shanghai minute', () => {
  assert.equal(memoirShareRewardReleaseDue(immediate, config, new Date('2026-12-22T23:58:59.999+08:00')), false)
  assert.equal(memoirShareRewardReleaseDue(immediate, config, new Date('2026-12-22T23:59:00+08:00')), true)
})
test('an exact administrator schedule takes precedence and unknown time fails closed', () => {
  const scheduled = { rewardGrantMode: 'SCHEDULED', rewardGrantAt: new Date('2026-12-22T20:00:00+08:00') }
  assert.equal(effectiveMemoirShareRewardTiming(scheduled, config), scheduled)
  assert.equal(memoirShareRewardReleaseDue({ ...scheduled, rewardGrantAt: new Date('2026-12-21T23:59:00+08:00') }, config, new Date('2026-12-22T00:00:00+08:00')), false)
  assert.equal(memoirShareRewardReleaseDue({ ...scheduled, rewardGrantAt: null }, config, new Date('2027-01-01')), false)
  assert.equal(memoirShareRewardReleaseDue(immediate, { ...config, settlementAt: new Date('2026-12-21T23:59:00+08:00') }, new Date('2027-01-01')), false)
})
test('other and test activities retain immediate behavior', () => {
  const now = new Date('2026-12-13T00:00:00+08:00')
  for (const other of [null, { ...config, publishedYear: null }, { ...config, year: 2025, publishedYear: 2025 }]) {
    assert.equal(memoirShareRewardReleaseDue(immediate, other, now), true)
  }
})
