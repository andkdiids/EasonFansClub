import assert from 'node:assert/strict'
import test from 'node:test'
import { bestFrameCheckinStreak, evaluateOfficialFrameOffer, frameDayKey, frameDayStart, frameOfferIsClaimable, officialFrameOfferSchema } from '../lib/official-frame-offer'

const raw = {
  rotation: 'ALL', mode: 'CONDITIONAL_CLAIM', visible: true, enabled: true, eligibility: {}, claims: {},
  conditions: [{ kind: 'CHECKIN_DATE', date: '2026-12-25' }, { kind: 'POST', count: 2 }],
}

test('validates modes, duplicated rules, and actual Shanghai calendar dates', () => {
  assert.ok(officialFrameOfferSchema.safeParse(raw).success)
  assert.ok(!officialFrameOfferSchema.safeParse({ ...raw, conditions: [{ kind: 'CHECKIN_DATE', date: '2026-02-29' }] }).success)
  assert.ok(!officialFrameOfferSchema.safeParse({ ...raw, conditions: [raw.conditions[0], raw.conditions[0]] }).success)
  assert.ok(!officialFrameOfferSchema.safeParse({ ...raw, mode: 'FREE' }).success)
  assert.ok(!officialFrameOfferSchema.safeParse({ ...raw, points: 50 }).success)
  assert.ok(!officialFrameOfferSchema.safeParse({ ...raw, mode: 'CONDITIONAL_AUTO', conditions: [] }).success)
  assert.ok(!officialFrameOfferSchema.safeParse({ ...raw, claims: { from: '2026-12-25T00:00:00+08:00', until: '2026-12-24T16:00:00Z' } }).success)
})

test('claim schedule is separate from eligibility period, inclusive start and exclusive end', () => {
  const offer = officialFrameOfferSchema.parse({ ...raw, eligibility: { until: '2026-12-26T00:00:00+08:00' }, claims: {
    from: '2026-12-26T00:00:00+08:00', until: '2026-12-28T00:00:00+08:00',
  } })
  assert.equal(frameOfferIsClaimable(offer, new Date('2026-12-25T15:59:59.999Z')), false)
  assert.equal(frameOfferIsClaimable(offer, new Date('2026-12-25T16:00:00.000Z')), true)
  assert.equal(frameOfferIsClaimable(offer, new Date('2026-12-27T16:00:00.000Z')), false)
  assert.equal(frameOfferIsClaimable({ ...offer, enabled: false }, new Date('2026-12-25T16:00:00.000Z')), false)
})

test('qualifying dates cross year and leap day without filling absent dates', () => {
  assert.equal(frameDayStart('2026-12-25').toISOString(), '2026-12-24T16:00:00.000Z')
  assert.equal(frameDayKey(new Date('2026-12-24T15:59:59.999Z')), '2026-12-24')
  assert.equal(frameDayKey(new Date('2026-12-24T16:00:00.000Z')), '2026-12-25')
  assert.equal(bestFrameCheckinStreak(['2027-01-01', '2026-12-30', '2026-12-31', '2026-12-31', '2027-01-03']), 3)
  assert.equal(bestFrameCheckinStreak(['2028-02-28', '2028-02-29', '2028-03-01']), 3)
  assert.equal(bestFrameCheckinStreak([]), 0)
})

test('ALL vs ANY, bounded progress, and invalid or failed evidence never grant', async () => {
  const offer = officialFrameOfferSchema.parse(raw)
  const evidence = async (rule: { kind: string }) => rule.kind === 'POST' ? 1 : 8
  const all = await evaluateOfficialFrameOffer(offer, evidence)
  assert.deepEqual(all, { eligible: false, progress: [
    { current: 1, target: 1, satisfied: true }, { current: 1, target: 2, satisfied: false },
  ] })
  assert.equal((await evaluateOfficialFrameOffer({ ...offer, rotation: 'ANY' }, evidence)).eligible, true)
  assert.equal((await evaluateOfficialFrameOffer({ ...offer, rotation: 'ANY' }, async () => NaN)).eligible, false)
  await assert.rejects(evaluateOfficialFrameOffer(offer, async () => { throw new Error('Evidence unavailable') }))
})
