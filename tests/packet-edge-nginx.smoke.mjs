import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'

const port = Number(process.env.PACKET_EDGE_NGINX_QA_PORT)
const disabledPort = Number(process.env.PACKET_EDGE_NGINX_QA_DISABLED_PORT)
const route = '/api/redemption-codes/packets'
test('Nginx packet edge only: controlled admission, default off, and no replay', { skip: !port || !disabledPort, timeout: 20_000 }, async () => {
  function via(p, path, init = {}) {
    assert.ok(Number.isInteger(p) && p > 1024 && p < 65536)
    return fetch('http://127.0.0.1:' + p + path, { redirect: 'manual', signal: AbortSignal.timeout(4000), ...init })
  }
  const main = async path => (await via(port, path)).json()
  const post = (action, host = 'qa-one.test') => via(port, route, { method: 'POST', headers: { Host: host, 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
  assert.equal((await (await via(disabledPort, route)).json()).service, 'main-fixture')
  assert.equal((await main(route + '/other')).service, 'main-fixture')
  const wave = Array.from({ length: 10 }, (_, i) => post('hold', i % 2 ? 'qa-two.test' : 'qa-one.test'))
  let state
  for (let i = 0; i < 50; i++) {
    state = (await main('/fixture-state')).counters
    if (state.active === 10) break
    await wait(10)
  }
  assert.equal(state.active, 10)
  const busy = await post('sentinel')
  assert.equal(busy.status, 503)
  assert.equal(busy.headers.get('retry-after'), '3')
  assert.equal((await busy.json()).code, 'PACKET_BUSY')
  assert.equal((await main('/api/notifications/unread-count')).service, 'main-fixture')
  const held = await Promise.all(wave)
  assert.ok(held.every(r => r.status === 200))
  const upstreamBusy = await post('upstream-503')
  assert.equal(upstreamBusy.status, 503)
  assert.equal(upstreamBusy.headers.get('retry-after'), null)
  assert.equal((await upstreamBusy.json()).code, 'AUTH_SERVICE_UNAVAILABLE')
  const lost = await post('break')
  assert.equal(lost.status, 503)
  assert.equal(lost.headers.get('retry-after'), null)
  assert.equal((await lost.json()).code, 'CLAIM_RESULT_UNKNOWN')
  const inspected = await via(port, route + '?cursor=abc', { method: 'POST', headers: { Authorization: 'Bearer synthetic', Cookie: 'qa=1', Origin: 'https://qa-one.test', 'X-ECFC-Client-IP': '198.51.100.1', 'X-Middleware-Subrequest': 'synthetic' }, body: '{"action":"inspect"}' })
  const { client, ...seen } = await inspected.json()
  assert.ok(client && client !== '198.51.100.1')
  assert.deepEqual(seen, { url: route + '?cursor=abc', authorization: 'Bearer synthetic', cookie: 'qa=1', origin: 'https://qa-one.test', middleware: null, length: '20' })
  const oversized = await via(port, route, { method: 'POST', body: 'x'.repeat(8193) })
  assert.equal(oversized.status, 413)
  assert.deepEqual((await main('/fixture-state')).counters, { active: 0, claims: 10, lost: 1, peak: 10 })
})
