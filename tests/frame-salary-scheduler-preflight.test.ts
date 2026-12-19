import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyFrameSalaryCronEvidence as cron, verifyFrameSalarySchedulerPolicy as policy } from '../scripts/frame-salary-scheduler-preflight'

const begin = '# BEGIN ECFC FRAME MARKET'
const end = '# END ECFC FRAME MARKET'
const line = '*/10 * * * * cd /home/apps/easonfansclub/current && /usr/bin/flock -n /home/apps/easonfansclub/shared/frame-market-jobs.lock /usr/bin/node scripts/run-frame-market-jobs.mjs >> /home/apps/easonfansclub/shared/frame-market-jobs.log 2>&1'
const goodCron = [begin, line, end].join('\n')
const now = new Date('2026-12-19T15:20:00.000Z')
const release = new Date('2026-12-19T15:01:00.000Z')
const pass = '2026-12-19T15:10:00.000Z frame-creator-revenue=PASS'

test('requires the exact managed cron plus recent successful receipt for the current release', () => {
  assert.equal(cron(goodCron, pass, release, now).lastPass.toISOString(), '2026-12-19T15:10:00.000Z')
  for (const bad of [line, goodCron + '\n' + line, goodCron.replace('*', '2'), goodCron.replace('flock -n', 'flock -x'), goodCron.replace('/current', '/previous')]) {
    assert.throws(() => cron(bad, pass, release, now), /FRAME_SALARY_CRON_UNVERIFIED/)
  }
  for (const stale of ['', pass.replace('PASS', 'RETRY_REQUIRED'), pass + '\n2026-12-19T15:19:00.000Z frame-creator-revenue=RETRY_REQUIRED', pass.replace('15:10', '15:00'), pass.replace('15:10', '15:21')]) {
    assert.throws(() => cron(goodCron, stale, release, now), /FRAME_SALARY_CRON_RECEIPT_UNVERIFIED/)
  }
})

test('only first audited, exact prospective covered policy with no payroll history passes', () => {
  const expectedWeek = new Date('2026-12-20T16:00:00.000Z')
  const latest = { id: 'fixture-policy', version: 1, effectiveWeekStart: expectedWeek, enabled: true, payoutMinute: 10,
    tier1Count: 1, tier1Points: 27, tier2Count: 3, tier2Points: 74, tier3Count: 7, tier3Points: 127,
    createdById: 'fixture-admin', createdAt: new Date('2026-12-19T15:08:00.000Z') }
  const input = { now, coveredFrom: new Date('2026-12-19T15:05:00.000Z'), latest, firstEnabled: latest, expectedWeek,
    expectedVersion: 1, hasHistoricalPayroll: false, auditRecord: { after: { ...latest, effectiveWeekStart: expectedWeek.toISOString(), createdAt: latest.createdAt.toISOString() } } }
  assert.equal(policy(input).firstDueAt.toISOString(), '2026-12-27T16:10:00.000Z')
  assert.throws(() => policy({ ...input, auditRecord: null }), /POLICY_AUDIT_UNVERIFIED/)
  assert.throws(() => policy({ ...input, hasHistoricalPayroll: true }), /PAYROLL_HISTORY_PRESENT/)
  for (const changes of [
    { latest: null }, { firstEnabled: { ...latest, id: 'previous' } }, { expectedVersion: 2 },
    { now: expectedWeek }, { coveredFrom: new Date(+expectedWeek + 1) },
    { latest: { ...latest, tier3Points: 126 } }, { latest: { ...latest, enabled: false } },
  ]) assert.throws(() => policy({ ...input, ...changes }), /EXACT_FUTURE_POLICY_UNVERIFIED/)
})
