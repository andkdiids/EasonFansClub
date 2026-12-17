import { test } from 'node:test'
import assert from 'node:assert/strict'
import { disposableUrl, normalize, summarize, sqlTotals } from './packet-qa-mysql-sample.mjs'

test('only the exact acknowledged loopback disposable fixture is accepted', () => {
  const env = { PACKET_LOAD_QA_ACK: 'disposable-local-database',
    PACKET_LOAD_QA_DATABASE_URL: 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa' }
  assert.equal(new URL(disposableUrl(env)).searchParams.get('connection_limit'), '1')
  for (const suffix of ['?a=1', '/x', '#x']) assert.equal(disposableUrl({ ...env, PACKET_LOAD_QA_DATABASE_URL: env.PACKET_LOAD_QA_DATABASE_URL + suffix }), null)
  assert.equal(disposableUrl({ ...env, PACKET_LOAD_QA_DATABASE_URL: env.PACKET_LOAD_QA_DATABASE_URL.replace('127.0.0.1', '192.0.2.1') }), null)
  assert.equal(disposableUrl({ ...env, PACKET_LOAD_QA_ACK: '' }), null)
})

test('counters produce deltas, gauges remain endpoints, unsupported does not fake zero', () => {
  const start = normalize([{ Variable_name: 'Uptime', Value: '100' },
    { Variable_name: 'innodb_row_lock_waits', Value: '3' }, { Variable_name: 'Threads_running', Value: '2' },
    { Variable_name: 'Connections', Value: '9007199254740992' }, { Variable_name: 'secret', Value: '7' }])
  const end = { Uptime: 110, Innodb_row_lock_waits: 5, Threads_running: 1, Connections: 1234 }
  const item = summarize('split', start, end)
  assert.equal(item.counters.Innodb_row_lock_waits, 2)
  assert.equal(item.counters.Connections, null)
  assert.equal(item.counters.Innodb_row_lock_time, null)
  assert.deepEqual(item.gauges.Threads_running, { start: 2, end: 1 })
  assert.equal(start.secret, undefined)
  assert.equal(summarize('split', start, { ...end, Uptime: 90 }).status, 'unsupported-or-reset')
  assert.equal(summarize('split', start, { ...end, Innodb_row_lock_waits: 1 }).counters.Innodb_row_lock_waits, null)
})

test('diagnostic statement summaries distinguish missing bucket, reset and unavailable collector', () => {
  const before={Uptime:100,sql:sqlTotals([])}
  const after={Uptime:110,sql:sqlTotals([
    {bucket:'packet-tables',queryCount:3n,wallPs:'9000',lockPs:'30',rowsExamined:'7'},
    {bucket:'unexpected-class',queryCount:'12',wallPs:'20',secret:'never exported'},
  ])}
  const report=summarize('split',before,after)
  assert.deepEqual(report.statementFamilies['packet-tables'],{queryCount:3,wallPs:9000,lockPs:30,rowsExamined:7})
  assert.equal(report.statementFamilies['unexpected-class'],undefined)
  assert.equal(summarize('split',{...before,sql:{}},after).statementFamilies['packet-tables'].queryCount,null)
  assert.equal(summarize('split',before,{...after,Uptime:90}).statementFamilies['packet-tables'].queryCount,null)
  assert.equal(summarize('split',after,before).statementFamilies['packet-tables'].queryCount,null)
})
