import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { runInNewContext } from 'node:vm'
import { webAccountDocumentBootstrap } from '../lib/web-account-document-bootstrap'

const view = { containerId: 'group-a', generation: '4' }

test('document bootstrap pins the original group and generation and rejects stale intents', async () => {
  const calls: { input: RequestInfo | URL; init?: RequestInit }[] = []
  let retire!: () => void
  const window = { addEventListener: (name: string, listener: () => void) => { if (name === 'ecfc:account-view-invalidated') retire = listener }, location: new URL('https://ecfc.fans/settings/accounts'), fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init })
    return Response.json({ ok: true })
  } }
  runInNewContext(webAccountDocumentBootstrap(view), { window, URL, Request, Response, Headers, Promise })
  await window.fetch('/api/auth/me')
  await window.fetch(new Request('https://ecfc.fans/profile?_rsc=fixture', { headers: { RSC: '1' } }))
  for (const { init } of calls) {
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('x-ecfc-account-container'), view.containerId)
    assert.equal(headers.get('x-ecfc-account-generation'), view.generation)
    assert.equal(init?.redirect, 'error')
  }
  assert.equal(new Headers(calls[1].init?.headers).get('rsc'), '1')
  assert.equal((await window.fetch('/api/write', { method: 'POST', headers: { 'x-ecfc-account-generation': '5', 'x-ecfc-account-container': view.containerId } })).status, 409)
  assert.equal(calls.length, 2)
  await window.fetch('https://media.ecfc.fans/file')
  await window.fetch('/api/public', { credentials: 'omit' })
  assert.ok(calls.slice(2).every(call => !new Headers(call.init?.headers).has('x-ecfc-account-container')))
  assert.equal((await window.fetch('/api/write', { method: 'POST', mode: 'no-cors' })).status, 409)
  retire()
  assert.equal((await window.fetch('/api/private')).status, 409)
  assert.throws(() => webAccountDocumentBootstrap({ containerId: '</script>', generation: '4' }))
})

test('actual browser fetches include the fixed view before app bootstrap and never leak it to other origins', { skip: process.env.WEB_ACCOUNT_BROWSER_QA !== '1', timeout: 30000 }, async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const observed: { path: string; headers: Record<string, string> }[] = []
    await page.route('https://web-account.fixture/**', async route => {
      const req = route.request()
      const pathname = new URL(req.url()).pathname
      if (pathname === '/settings/accounts') {
        await route.fulfill({ contentType: 'text/html', body: '<head><script>' + webAccountDocumentBootstrap(view) + '</script></head><body>fixture</body>' })
        return
      }
      observed.push({ path: pathname, headers: req.headers() })
      await route.fulfill({ contentType: 'application/json', body: '{"ok":true}' })
    })
    await page.route('https://other-account.fixture/**', async route => {
      observed.push({ path: '/other', headers: route.request().headers() })
      await route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': 'https://web-account.fixture' }, body: '{"ok":true}' })
    })
    await page.goto('https://web-account.fixture/settings/accounts')
    const statuses = await page.evaluate(async () => [
      (await fetch('/api/auth/me')).status,
      (await fetch('/welcome?_rsc=fixture', { headers: { rsc: '1' } })).status,
      (await fetch('/api/write', { method: 'POST', headers: { 'x-ecfc-account-container': 'group-a', 'x-ecfc-account-generation': '5' } })).status,
      (await fetch('/api/public', { credentials: 'omit' })).status,
      (await fetch('https://other-account.fixture/a')).status,
    ])
    assert.deepEqual(statuses, [200, 200, 409, 200, 200])
    for (const row of observed.slice(0, 2)) {
      assert.equal(row.headers['x-ecfc-account-container'], view.containerId)
      assert.equal(row.headers['x-ecfc-account-generation'], view.generation)
    }
    assert.equal(observed[1].headers.rsc, '1')
    assert.deepEqual(observed.map(row => row.path), ['/api/auth/me', '/welcome', '/api/public', '/other'])
    assert.ok(observed.slice(2).every(row => !('x-ecfc-account-container' in row.headers)))
    assert.equal(await page.evaluate(async () => { window.dispatchEvent(new Event('ecfc:account-view-invalidated')); return (await fetch('/api/private')).status }), 409)
    assert.equal(observed.length, 4)
  } finally { await browser.close() }
})