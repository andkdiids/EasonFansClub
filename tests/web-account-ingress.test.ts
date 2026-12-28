import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { getWebAccountRequestActor, withWebAccountIngress } from '../lib/web-account-ingress'
import { webAccountCookieName } from '../lib/web-account-web-policy'

test('Web ingress does not mix identities when admitted requests overlap a switch', async () => {
  const a = { userId: 'fixture-a', slotId: 'a', containerId: 'container', generation: 1 }
  const b = { ...a, userId: 'fixture-b', slotId: 'b', generation: 2 }
  let current = a
  let entered!: () => void
  let release!: () => void
  const inside = new Promise<void>((ok) => { entered = ok })
  const wait = new Promise<void>((ok) => { release = ok })
  const handler = withWebAccountIngress(async (req, res) => {
    if (req.url === '/api/slow') { entered(); await wait }
    if (req.url?.startsWith('/api/studio/frame-assets/')) { res.end(req.url+'|'+(getWebAccountRequestActor()?.userId??'ordinary')); return }
    res.end(getWebAccountRequestActor()?.userId ?? 'ordinary')
  }, async (value) => value === 'test-fixture' ? current : null, () => true)
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const request = (path: string, generation?: number, method = 'GET', cookie = webAccountCookieName + '=test-fixture', more: Record<string, string> = {}) =>
    fetch('http://127.0.0.1:' + addr.port + path, { method, headers: { cookie, ...(generation ? {
      'x-ecfc-account-container': 'container', 'x-ecfc-account-generation': String(generation),
    } : {}), ...more } })
  try {
    const old = request('/api/slow', 1, 'POST')
    await inside
    current = b
    const frame='/api/studio/frame-assets/fixture-frame'
    const pinned=frame+'?ecfcAccountView=container&ecfcAccountGeneration=2'
    assert.equal((await request(frame)).status,409)
    assert.equal(await (await request(pinned)).text(),frame+'|fixture-b')
    assert.equal((await request(frame+'?ecfcAccountView=container&ecfcAccountGeneration=1')).status,409)
    assert.equal((await request(pinned,undefined,'POST')).status,409)
    assert.equal((await request('/api/studio/frame-assets?ecfcAccountView=container&ecfcAccountGeneration=2')).status,409)
    assert.equal((await request('/api/write', 1, 'POST')).status, 409)
    assert.equal((await request('/api/private')).status, 409)
    assert.equal((await request('/api/private', 2, 'GET', undefined, { 'x-ecfc-account-container': 'other' })).status, 409)
    assert.equal(await (await request('/api/private', 2)).text(), 'fixture-b')
    const nav = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
    assert.equal((await request('/api/private', undefined, 'GET', undefined, nav)).status, 409)
    assert.equal((await request('/api/private', 2, 'GET', webAccountCookieName + '=expired; legacy=test')).status, 401)
    assert.equal((await request('/api/private', 2, 'GET', webAccountCookieName + '=test-fixture; ' + webAccountCookieName + '=test-fixture')).status, 401)
    assert.equal(await (await request('/api/private', undefined, 'GET', 'legacy=test')).text(), 'ordinary')
    assert.equal((await request('/api/write', 1, 'POST', 'legacy=test')).status, 409)
    release()
    assert.equal(await (await old).text(), 'fixture-a')
    assert.equal(getWebAccountRequestActor(), undefined)
  } finally {
    release()
    server.closeAllConnections()
    await new Promise<void>((ok) => server.close(() => ok()))
  }
})
