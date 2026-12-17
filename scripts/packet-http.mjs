import { access } from 'node:fs/promises'
import { createServer } from 'node:http'

const host = '127.0.0.1'
const route = '/api/redemption-codes/packets'
const maxBody = 8 * 1024
const maxActive = 12
const busy = { ok: false, code: 'PACKET_BUSY', message: '当前领取人数较多，请稍后再试。' }

function json(response, status, body, extra = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra })
  response.end(JSON.stringify(body))
}

async function main() {
  const port = Number(process.env.PACKET_HTTP_PORT ?? '3012')
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid PACKET_HTTP_PORT')
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev-secret-change-before-production') throw new Error('Explicit JWT_SECRET required')
  let database
  try { database = new URL(process.env.DATABASE_URL ?? '') } catch { throw new Error('Explicit MySQL DATABASE_URL required') }
  if (database.protocol !== 'mysql:') throw new Error('Explicit MySQL DATABASE_URL required')
  database.searchParams.set('connection_limit', '4')
  database.searchParams.set('pool_timeout', '2')
  database.searchParams.set('connect_timeout', '3')
  process.env.DATABASE_URL = database.toString()
  process.env.NODE_ENV = 'production'
  process.env.REDEMPTION_PACKET_DB_ISOLATION = '1'
  // Reuse the one already capped default client in this dedicated process.
  process.env.REDEMPTION_PACKET_HTTP_RUNTIME = '1'

  const dist = process.env.PACKET_HTTP_ISOLATED_BUILD === '1' ? '.next-packet-http' : '.next'
  await access(dist + '/server/app' + route + '/route.js')
    .catch(() => { throw new Error('Matching production Next build with packet route required') })
  await import('next/dist/server/node-environment.js')
  const { default: next } = await import('next')
  const app = next({ dev: false, hostname: host, port })
  await app.prepare()
  const handle = app.getRequestHandler()
  let active = 0
  const ref = createServer({
    maxHeaderSize: 16 * 1024,
    headersTimeout: 5_000,
    requestTimeout: 8_000,
    connectionsCheckingInterval: 1_000,
    keepAliveTimeout: 2_000,
  }, async (request, response) => {
    const target = request.url ?? ''
    const path = target.split('?')[0]
    if (request.method === 'GET' && target === '/healthz') {
      json(response, 200, { ok: true, service: 'redemption-packet-http' })
      return
    }
    if (path !== route || target.includes('#')) {
      json(response, 404, { ok: false }, { Connection: 'close' })
      return
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      json(response, 405, { ok: false }, { Allow: 'GET, POST', Connection: 'close' })
      return
    }
    const length = request.headers['content-length']
    if (request.headers['transfer-encoding'] || (request.method === 'POST' && length == null)) {
      json(response, 411, { ok: false }, { Connection: 'close' })
      return
    }
    if ((length != null && Number(length) > maxBody) || (request.method === 'GET' && Number(length ?? 0) > 0)) {
      json(response, 413, { ok: false }, { Connection: 'close' })
      return
    }
    if (active >= maxActive) {
      json(response, 503, busy, { 'Retry-After': '3', Connection: 'close' })
      return
    }
    active++
    try {
      await handle(request, response)
    } catch {
      if (!response.headersSent) json(response, 503, busy, { 'Retry-After': '3', Connection: 'close' })
      else response.destroy()
    } finally {
      active--
    }
  })
  ref.maxConnections = 96
  ref.on('upgrade', (_request, socket) => socket.destroy())
  // Reject Expect: 100-continue at the local listener; the trusted proxy must
  // buffer/check POST bodies and forward a Content-Length instead.
  ref.on('checkContinue', (_request, response) => json(response, 417, {ok:false}, {Connection:'close'}))
  ref.on('error', (error) => {
    console.error('[packet-http] listener failed:', error.code ?? 'UNKNOWN')
    process.exitCode = 1
  })
  ref.listen(port, host, () => console.info('[packet-http] ready on loopback', port))
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      ref.close(() => process.exit())
      setTimeout(() => process.exit(1), 20_000).unref()
    })
  }
}

main().catch((error) => {
  console.error('[packet-http] startup failed:', error.message)
  process.exitCode = 1
})
