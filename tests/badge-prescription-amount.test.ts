import assert from 'node:assert/strict'
import test from 'node:test'
import { getHistoricalBackfillCapability } from '../lib/badge-historical'
import { prescriptionAmountDrawWhere, prescriptionAmountMetricKey, readPrescriptionAmountBadgeConfig } from '../lib/badge-prescription-amount'
import { BADGE_RULE_REGISTRY, generateBadgeAcquisitionDescription, parseBadgeRuleInput } from '../lib/badge-rules'

const ruleType = 'PRESCRIPTION_AMOUNT_DRAW_COUNT'

test('configurable amounts and repeat thresholds are independent, with history enabled by default', () => {
  for (const [amount, threshold] of [[7, 27], [27, 27], [74, 7]]) {
    const parsed = parseBadgeRuleInput({ ruleType, operator: 'GTE', threshold, configJson: { amount } })
    assert.equal(parsed.error, undefined)
    assert.equal(parsed.rule?.threshold, threshold)
    assert.deepEqual(parsed.rule?.configJson, { amount, includeHistory: true })
    assert.equal(generateBadgeAcquisitionDescription(ruleType, threshold, parsed.rule?.configJson), `累计${threshold}次领取到${amount}挂号费的每日处方`)
  }
  assert.notEqual(prescriptionAmountMetricKey({ amount: 7 }), prescriptionAmountMetricKey({ amount: 27 }))
  assert.equal(getHistoricalBackfillCapability(ruleType).supported, true)
  assert.equal(BADGE_RULE_REGISTRY[ruleType].supportsRetentionWhileEligible, false)
})

test('only exact same-user prescription ledger credits count, with an optional trusted start', () => {
  const startsAt = '2026-12-08T10:00:00.000Z'
  const config = readPrescriptionAmountBadgeConfig({ amount: 7, includeHistory: false, startsAt })
  assert.ok(config)
  assert.deepEqual(prescriptionAmountDrawWhere('owner', config), {
    userId: 'owner',
    points: 7,
    createdAt: { gte: new Date(startsAt) },
    PointLog: { is: { userId: 'owner', action: 'ENTERTAINMENT_DAILY_DRAW', points: 7 } },
  })
  assert.notEqual(prescriptionAmountMetricKey(config && { amount: 7, includeHistory: false, startsAt }), prescriptionAmountMetricKey({ amount: 7 }))
})

test('reject invalid amount and count, ignore client-submitted cohort dates', () => {
  for (const amount of [0, -1, 7.5, '7', 2147483648]) {
    assert.ok(parseBadgeRuleInput({ ruleType, threshold: 27, configJson: { amount } }).error)
  }
  assert.ok(parseBadgeRuleInput({ ruleType, threshold: 0, configJson: { amount: 7 } }).error)
  assert.ok(parseBadgeRuleInput({ ruleType, threshold: 27, configJson: { amount: 7, includeHistory: 'false' } }).error)
  assert.equal(readPrescriptionAmountBadgeConfig({ amount: 7, includeHistory: false, startsAt: 'invalid' }), null)
  const parsed = parseBadgeRuleInput({ ruleType, threshold: 27, configJson: { amount: 7, includeHistory: false, startsAt: '1970-01-01T00:00:00.000Z' } })
  const saved = readPrescriptionAmountBadgeConfig(parsed.rule?.configJson)
  assert.ok(saved?.startsAt)
  assert.ok(Math.abs(saved.startsAt.getTime() - Date.now()) < 5_000)
})
