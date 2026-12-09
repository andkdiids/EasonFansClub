import assert from 'node:assert/strict'
import test from 'node:test'
import { followTransaction, readAndResetFollowMetrics, startFollowMeasurement } from '../lib/follow-observability'
import { assertLoopbackFollowQa } from '../lib/follow-perf-qa'
import { withRelationRetry } from '../lib/relation-lock'

test('benchmark guard rejects production, general DSNs, tunnels with URL overrides and nonloopback accounts', () => {
  const url = 'mysql://ecfc_follow_perf_qa:test-fixture-only-123456789@127.0.0.1:3306/ecfc_follow_perf_qa?connection_limit=8'
  assert.equal(assertLoopbackFollowQa(url, 'test'), url)
  assert.throws(() => assertLoopbackFollowQa(url, 'production'), /disabled/)
  for (const value of [
    undefined, 'mysql://root:sensitive@127.0.0.1:3306/ecfc_follow_perf_qa?connection_limit=8',
    url.replace('127.0.0.1', 'db.example.test'), url.replace('127.0.0.1', 'localhost'),
    url.replace(':3306/', ':80/'), url.replace('/ecfc_follow_perf_qa?', '/shared?'),
    url + '&socket=/tmp/mysql.sock', url + '&sslaccept=accept_invalid_certs',
  ]) assert.throws(() => assertLoopbackFollowQa(value), /dedicated|exact limited/)
})

test('opt-in metrics report bounded buckets and retry classes without request details', async () => {
  const before = process.env.FOLLOW_OBSERVABILITY
  try {
    delete process.env.FOLLOW_OBSERVABILITY
    assert.equal(startFollowMeasurement(), undefined)
    assert.equal(await followTransaction(undefined, 'relation', async (entered, locked) => { entered(); locked(0); return 7 }), 7)
    process.env.FOLLOW_OBSERVABILITY = '1'
    readAndResetFollowMetrics()
    const metric = startFollowMeasurement()!
    metric.preflight()
    let calls = 0
    assert.equal(await withRelationRetry(() => followTransaction(metric, 'relation', async (entered, locked) => {
      entered(); locked(metric.start())
      if (++calls === 1) throw Object.assign(new Error('private-test-identifier'), { code: 'P2010', meta: { code: 1213 } })
      return 42
    }), metric.retry), 42)
    const failure = new Error('sensitive-application-text')
    await assert.rejects(() => followTransaction(metric, 'notice', async (entered) => { entered(); throw failure }), e => e === failure)
    metric.noticeError()
    metric.finish('ok')
    const state = readAndResetFollowMetrics()
    assert.deepEqual(state.retries, { conflict: 0, deadlock: 1, timeout: 0 })
    assert.deepEqual(state.outcomes, { ok: 1, denied: 0, error: 0, notice_error: 1 })
    assert.equal(state.histograms.preflight.count, 1)
    assert.equal(state.histograms.request.count, 1)
    assert.equal(state.histograms.relation_admission.count, 2)
    assert.equal(state.histograms.relation_lock_query.count, 2)
    assert.equal(state.histograms.relation_transaction.count, 2)
    assert.equal(state.histograms.notice_transaction.count, 1)
    assert.equal(state.histograms.relation_lock_query.buckets.reduce((n, v) => n + v, 0), 2)
    assert.doesNotMatch(JSON.stringify(state), /private-test-identifier|sensitive-application-text/)
    assert.equal(readAndResetFollowMetrics().histograms.request.count, 0)
  } finally {
    if (before === undefined) delete process.env.FOLLOW_OBSERVABILITY
    else process.env.FOLLOW_OBSERVABILITY = before
  }
})

test('combined reads bind actor, target, titles and date without interpolating SQL', async () => {
  const { pairEligibilityQuery, followNoticeQuery, followNoticeTitles } = await import('../lib/follow-pair-reads')
  const a = "person'one", b = 'person-two'
  const cutoff = new Date('2026-12-09T05:40:00Z')
  const guard = pairEligibilityQuery(a, b)
  assert.deepEqual(guard.values, [a, b, a, b, b, a])
  const notice = followNoticeQuery(a, b, cutoff, followNoticeTitles)
  assert.deepEqual(notice.values, [a, b, b, a, ...followNoticeTitles, cutoff])
  for (const query of [guard, notice]) {
    assert.ok(!query.sql.includes(a) && !query.sql.includes(b))
    assert.ok(!query.sql.includes('FOR UPDATE'), 'Original sorted lock remains in caller')
  }
})
