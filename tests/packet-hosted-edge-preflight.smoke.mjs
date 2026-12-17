import assert from 'node:assert/strict'
import { test } from 'node:test'
import { qaJsonResponse } from './fixtures/packet-qa-json-response.mjs'

test('packet QA records real status separately from transport and parsing failures', async () => {
  const caseOf = (status, body, headers) => qaJsonResponse(async () => new Response(body, { status, headers }))
  const redirect = await caseOf(307, '', { Location: '/hidden' })
  assert.equal(redirect.status, 307)
  assert.equal(redirect.issue, 'http_redirect')
  const html = await caseOf(502, '<html>bad upstream</html>', { 'Content-Type': 'text/html' })
  assert.equal(html.status, 502)
  assert.equal(html.issue, 'http_non_json')
  const invalid = await caseOf(200, 'not json', { 'Content-Type': 'application/json' })
  assert.equal(invalid.status, 200)
  assert.equal(invalid.issue, 'http_invalid_json')
  const refused = await qaJsonResponse(async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }) })
  assert.equal(refused.status, 0)
  assert.equal(refused.issue, 'transport_no_response')
  assert.equal(refused.json.code, 'ECONNREFUSED')
})

test('hosted Linux edge config keeps notification auth intact in both modes', { skip: process.env.PACKET_HOSTED_EDGE_PREFLIGHT_SMOKE !== '1' }, async () => {
  const send = (port, path, auth) => fetch('http://127.0.0.1:' + port + path, {
    redirect: 'manual', signal: AbortSignal.timeout(1500),
    headers: auth ? { Authorization: 'Bearer qa-synthetic-notification', 'X-QA-Client-IP': '11.0.0.2' } : undefined,
  })
  const path = '/api/notifications/unread-count'
  const direct = await qaJsonResponse(() => send(3000, path, true))
  assert.equal(direct.status, 200)
  assert.equal(direct.json.count, 3)
  for (const port of [8080, 8081]) {
    assert.equal((await send(port, '/__packet_qa_edge_ready')).status, 204)
    const unauthenticated = await qaJsonResponse(() => send(port, path, false))
    assert.equal(unauthenticated.status, 401)
    assert.equal(unauthenticated.issue, null)
    const proxied = await qaJsonResponse(() => send(port, path, true))
    assert.equal(proxied.status, 200)
    assert.equal(proxied.issue, null)
    assert.equal(proxied.json.count, 3)
    assert.equal(proxied.json.edgeIP, '11.0.0.2')
  }
})
