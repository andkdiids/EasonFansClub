import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import { SignJWT } from 'jose'

const jwt = 'isolated-packet-http-browser-cookie-signing-key'
const mobileJwt = 'isolated-packet-http-mobile-bearer-signing-key'
const route = '/api/redemption-codes/packets'
const secret = (value) => new TextEncoder().encode(value)

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

test('standalone production Next packet process: exact routes and fail-closed authentication', {
  timeout: 65_000, skip: process.env.PACKET_HTTP_SMOKE !== '1',
}, async (t) => {
  const port = await freePort()
  // Port 1 is not the app database. The outage is deliberate; neither this
  // process nor its auth tokens can use a developer or production database.
  const child = spawn(process.execPath, ['scripts/packet-http.mjs'], {
    env: { ...process.env, PACKET_HTTP_PORT: String(port), PACKET_HTTP_ISOLATED_BUILD: '1',
      DATABASE_URL: 'mysql://packet_http_smoke:nonsecret@127.0.0.1:1/packet_http_smoke',
      NODE_ENV: 'production', JWT_SECRET: jwt, MOBILE_ACCESS_TOKEN_SECRET: mobileJwt,
      NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (data) => { log += data })
  child.stderr.on('data', (data) => { log += data })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
  })
  const base = 'http://127.0.0.1:' + port
  const send = (path, init = {}) => fetch(base + path, { signal: AbortSignal.timeout(10_000), ...init })
  for (let iteration = 0; iteration < 120; iteration++) {
    if (child.exitCode !== null) assert.fail('Packet process exited: ' + log)
    const health = await send('/healthz').catch(() => null)
    if (health?.ok && (await health.json()).service === 'redemption-packet-http') break
    if (iteration === 119) assert.fail('Packet process failed readiness: ' + log)
    await wait(300)
  }
  for (const path of ['/', '/api/health', '/ws', route + '/', route + '/history', '/api/admin/redemption-codes/packets']) {
    assert.equal((await send(path)).status, 404, path)
  }
  assert.equal((await send(route, { method: 'PUT' })).status, 405)
  assert.equal((await send(route, { method: 'POST', body: 'x'.repeat(8193) })).status, 413)
  assert.equal((await send(route + '?cursor=test')).status, 401)
  assert.equal((await send(route, { headers: { authorization: 'Bearer invalid' } })).status, 401)
  assert.equal((await send(route, { headers: { cookie: 'eason_fans_session=invalid' } })).status, 401)
  const browser = await new SignJWT({ id: 'packet-runtime-browser-test', role: 'USER', sessionIssuedAtMs: Date.now() })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('3m').sign(secret(jwt))
  const bearer = await new SignJWT({ sid: 'packet-runtime-native-test', typ: 'mobile_access' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setIssuer('ecfc').setAudience('ecfc-mobile')
    .setSubject('packet-runtime-native-user').setIssuedAt().setExpirationTime('3m').sign(secret(mobileJwt))
  const post = (headers) => send(route, { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-Forwarded-Host': 'www.ecfc.fans', 'X-Forwarded-Proto': 'https', ...headers,
  }, body: JSON.stringify({ action: 'LOOKUP', password: 'isolated-smoke' }) })
  const browserHeaders = { cookie: 'eason_fans_session=' + browser, origin: 'https://www.ecfc.fans' }
  const bearerHeaders = { authorization: 'Bearer ' + bearer }
  assert.equal((await post({ ...browserHeaders, origin: 'https://unrelated.example', 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await post({ ...browserHeaders, authorization: 'Bearer invalid' })).status, 401)
  for (const headers of [browserHeaders, bearerHeaders]) {
    const result = await post(headers)
    assert.equal(result.status, 503, 'expected exact route to verify signature and fail closed when DB is offline: ' + log)
    assert.match(result.headers.get('cache-control') ?? '', /no-store/)
    assert.match((await result.json()).code, /^(AUTH_SERVICE_UNAVAILABLE|PACKET_BUSY)$/)
  }
  assert.equal((await send('/healthz')).status, 200)
})
