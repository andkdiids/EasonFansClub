import assert from 'node:assert/strict'
import test from 'node:test'
import { accountViewHeaders, createBrowserAccountTransport, openBrowserAccountInvalidation, probeWebAccountDocument, renewBrowserAccount, readBrowserAccountView } from '../lib/web-account-browser'

const oldView = { containerId: 'example-group', generation: '1' }

test('Web account action keeps its page identity and is never replayed after a connection loss', async () => {
  let finish!: (value: Response) => void
  const calls: unknown[] = []
  const client = createBrowserAccountTransport(async (_input, init) => {
    calls.push(JSON.parse(String(init?.body)))
    return new Promise((resolve) => { finish = resolve })
  })
  const view = { ...oldView }
  const sent = client.change({ action: 'switch', slotId: 'target' }, view)
  view.generation = '2'
  assert.equal((await client.change({ action: 'switch', slotId: 'target' }, view)).code, 'IN_PROGRESS')
  finish(new Response('socket terminated', { status: 502 }))
  assert.equal((await sent).code, 'OUTCOME_UNKNOWN')
  assert.equal((await client.change({ action: 'switch', slotId: 'target' }, view)).code, 'STALE_ACCOUNT_VIEW')
  assert.deepEqual(calls, [{ action: 'switch', slotId: 'target', ...oldView }])
})

test('browser request fence accepts only validated group and generation; success invalidates that transport', async () => {
  assert.equal(readBrowserAccountView({ ...oldView, generation: '01' }), null)
  assert.equal(readBrowserAccountView({ ...oldView, generation: '2147483648' }), null)
  assert.equal(accountViewHeaders(oldView, { 'x-ecfc-account-generation': '2' }).get('x-ecfc-account-generation'), '1')
  const client = createBrowserAccountTransport(async (endpoint, init) => {
    assert.equal(endpoint, '/api/auth/web-accounts')
    assert.equal(init?.cache, 'no-store')
    assert.equal(init?.credentials, 'same-origin')
    assert.equal(init?.redirect, 'error')
    return Response.json({ ok: true, code: 'SWITCHED' })
  })
  assert.equal((await client.change({ action: 'switch', slotId: 'target' }, oldView)).code, 'SWITCHED')
  assert.equal((await client.change({ action: 'switch', slotId: 'target' }, oldView)).code, 'STALE_ACCOUNT_VIEW')
})

test('tab invalidation broadcasts only a fixed signal without session, account or view data', async () => {
  const listener = new BroadcastChannel('ecfc:web-account-invalidation:v1')
  const timeout = AbortSignal.timeout(2_000)
  const sender = openBrowserAccountInvalidation(() => assert.fail('sender cannot receive its own message'))
  assert.ok(sender)
  try {
    const result = new Promise<unknown>((resolve, reject) => {
      listener.onmessage = (event) => resolve(event.data)
      timeout.addEventListener('abort', () => reject(timeout.reason), { once: true })
    })
    sender.notify()
    assert.equal(await result, 'account-view-changed')
  } finally {
    sender.close()
    listener.close()
  }
})

test('list requests carry the document fence and establishment carries the original legacy owner precondition', async () => {
  const calls: RequestInit[] = []
  const transport = createBrowserAccountTransport(async (_url, init) => {
    calls.push(init ?? {})
    return Response.json({ ok: true, code: 'OK' })
  })
  await transport.list(oldView)
  const headers = new Headers(calls[0].headers)
  assert.equal(headers.get('x-ecfc-account-container'), oldView.containerId)
  assert.equal(headers.get('x-ecfc-account-generation'), oldView.generation)
  const invalid = await transport.list({ ...oldView, generation: '0' })
  assert.equal(invalid.code, 'STALE_ACCOUNT_VIEW')
  assert.equal(calls.length, 1)
  await transport.change({ action: 'establish', expectedUserId: 'fixture-original-owner' })
  assert.deepEqual(JSON.parse(String(calls[1].body)), { action: 'establish', expectedUserId: 'fixture-original-owner' })
})
test('background identity probe distinguishes current, changed and transient errors without returning account data', async () => {
  const statuses = [204, 409, 401, 503, 404]
  const outcomes = ['current', 'changed', 'changed', 'unknown', 'unknown']
  for (const [index, status] of statuses.entries()) {
    const result = await probeWebAccountDocument({ ownerId: 'fixture-a', view: oldView }, async (_input, init) => {
      assert.equal(init?.method, 'HEAD')
      assert.equal(init?.cache, 'no-store')
      assert.equal(new Headers(init?.headers).get('x-ecfc-account-generation'), oldView.generation)
      assert.equal(new Headers(init?.headers).has('x-ecfc-account-legacy-owner'), false)
      return new Response(null, { status })
    })
    assert.equal(result, outcomes[index])
  }
  await probeWebAccountDocument({ ownerId: 'fixture-a', view: null }, async (_input, init) => {
    assert.equal(new Headers(init?.headers).get('x-ecfc-account-legacy-owner'), 'fixture-a')
    return new Response(null, { status: 204 })
  })
  assert.equal(await probeWebAccountDocument({ ownerId: 'fixture-a', view: oldView }, async () => { throw Error('network offline') }), 'unknown')
})
test('foreground renewal binds the existing account view and returns no new account or retry',async()=>{
  let attempts=0
  const send:typeof fetch=async(_input,init)=>{
    attempts++;assert.equal(init?.method,'POST');assert.equal(new Headers(init?.headers).get('x-ecfc-account-container'),oldView.containerId)
    assert.deepEqual(JSON.parse(String(init?.body)),{action:'renew',...oldView})
    return new Response(JSON.stringify({ok:true,code:'RENEWED'}),{status:200})
  }
  assert.equal(await renewBrowserAccount(oldView,send),'current');assert.equal(attempts,1)
  assert.equal(await renewBrowserAccount(oldView,async()=>new Response(null,{status:409})),'changed')
  assert.equal(await renewBrowserAccount(oldView,async()=>new Response(null,{status:503})),'unknown')
  assert.equal(await renewBrowserAccount(oldView,async()=>{throw Error('offline')}),'unknown')
  await probeWebAccountDocument({ownerId:'fixture-a',view:null,legacyVersion:'a'.repeat(64)},async(_input,init)=>{
    assert.equal(new Headers(init?.headers).get('x-ecfc-account-legacy-session'),'a'.repeat(64));return new Response(null,{status:204})
  })
})
