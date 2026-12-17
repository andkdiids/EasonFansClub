import { AsyncLocalStorage } from 'node:async_hooks'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { assertLoopbackFollowQa } from '../../lib/follow-perf-qa'

const hostname = '127.0.0.1'
const port = 31827
const host = hostname + ':' + port
const origin = 'http://' + host
const syntheticId = 'fhttp-[a-z0-9-]{1,52}'
const follow = new RegExp('^/api/friends/(' + syntheticId + ')/follow$')
const connections = new RegExp('^/api/users/(' + syntheticId + ')/connections$')

function reject(response: ServerResponse, status: number) {
  response.writeHead(status, { 'Cache-Control': 'no-store', 'Connection': 'close' }).end()
}

function admit(request: IncomingMessage) {
  if (request.socket.remoteAddress !== hostname || request.headers.host !== host) return null
  if (request.headers['x-forwarded-host'] || request.headers['x-forwarded-proto'] || request.headers['x-forwarded-for']
    || request.headers.forwarded || request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) !== 0) return null
  const path = request.url
  if (!path || path.length > 256 || !path.startsWith('/') || path.startsWith('//')) return null
  const url = new URL(path, origin)
  if (url.origin !== origin) return null
  if (request.method === 'GET' && url.pathname === '/health/follow-fixture' && !url.search) {
    return { kind: 'ready' as const }
  }
  const followMatch = follow.exec(url.pathname)
  if (request.method === 'POST' && followMatch && !url.search) return { kind: 'follow' as const, url, id: followMatch[1] }
  const readMatch = connections.exec(url.pathname)
  if (request.method === 'GET' && readMatch && url.search === '?tab=followers') return { kind: 'followers' as const, url, id: readMatch[1] }
  return null
}

async function main() {
  if (process.env.FOLLOW_HTTP_QA !== '1' || process.env.FOLLOW_HTTP_BASE !== origin
    || process.env.JWT_SECRET !== 'isolated-follow-http-only-not-a-production-secret') {
    throw new Error('Fixture requires explicit isolated origin and synthetic session key')
  }
  const database = assertLoopbackFollowQa(process.env.FOLLOW_PERF_DATABASE_URL, process.env.NODE_ENV)
  if (database !== process.env.DATABASE_URL || new URL(database).port !== '3306') {
    throw new Error('Fixture requires its dedicated loopback database')
  }
  // Next normally installs this before importing the App Router's storage.
  if (!('AsyncLocalStorage' in globalThis)) Object.defineProperty(globalThis, 'AsyncLocalStorage', { value: AsyncLocalStorage })
  const [{ NextRequest }, { middleware }, { POST }, { GET }, { createRequestStoreForAPI }, { createWorkStore },
    { getImplicitTags }, { workUnitAsyncStorage }, { workAsyncStorage }] = await Promise.all([
    import('next/server'),
    import('../../middleware'),
    import('../../app/api/friends/[userId]/follow/route'),
    import('../../app/api/users/[userId]/connections/route'),
    import('next/dist/server/async-storage/request-store'),
    import('next/dist/server/async-storage/work-store'),
    import('next/dist/server/lib/implicit-tags'),
    import('next/dist/server/app-render/work-unit-async-storage.external'),
    import('next/dist/server/app-render/work-async-storage.external'),
  ])
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 4000, headersTimeout: 3000 }, async (incoming, response) => {
    try {
      const route = admit(incoming)
      if (!route) return reject(response, 400)
      if (route.kind === 'ready') return response.writeHead(204).end()

      const headers = new Headers()
      for (const name of ['host', 'cookie', 'origin', 'referer', 'sec-fetch-site']) {
        const value = incoming.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      const request = new NextRequest(route.url, { method: incoming.method, headers })
      const preflight = await middleware(request)
      let result: Response
      if (preflight.headers.get('x-middleware-next') !== '1') {
        result = preflight
      } else {
        // Never silently ignore a middleware routing/header rewrite.
        if (preflight.headers.has('x-middleware-override-headers') || preflight.headers.has('x-middleware-rewrite')) {
          return reject(response, 500)
        }
        const page = route.kind === 'follow' ? '/api/friends/[userId]/follow/route' : '/api/users/[userId]/connections/route'
        const tags = await getImplicitTags(page, request.nextUrl, null)
        const store = createRequestStoreForAPI(request, request.nextUrl, tags, undefined, undefined)
        const work = createWorkStore({
          page, buildId: 'isolated-follow-http', previouslyRevalidatedTags: [],
          renderOpts: {
            experimental: { isRoutePPREnabled: false, cacheComponents: false, authInterrupts: false },
            assetPrefix: '', supportsDynamicResponse: true, shouldWaitOnAllReady: false,
            isRevalidate: false, nextExport: false, isDraftMode: false, isDebugDynamicAccesses: false,
            dev: false, hasReadableErrorStacks: false,
            waitUntil: undefined, onAfterTaskError: undefined, onClose: callback => { response.once('close', callback) },
          },
        })
        const context = { params: Promise.resolve({ userId: route.id }) }
        result = await workUnitAsyncStorage.run(store, () => workAsyncStorage.run(work, () =>
          route.kind === 'follow' ? POST(request, context) : GET(request, context)))
      }
      const body = Buffer.from(await result.arrayBuffer())
      const type = result.headers.get('Content-Type')
      response.writeHead(result.status, {
        'Cache-Control': result.headers.get('Cache-Control') ?? 'no-store',
        'Content-Length': body.byteLength, ...(type ? { 'Content-Type': type } : {}),
      }).end(body)
    } catch {
      reject(response, 500)
    }
  })
  server.maxHeadersCount = 40
  server.on('error', () => { console.error('Isolated HTTP listener failed'); process.exitCode = 1 })
  server.listen({ host: hostname, port }, () => console.info('[follow-http-fixture] real handler/middleware listener ready'))
  const stop = () => { server.closeAllConnections(); server.close(() => process.exit(0)) }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

void main().catch(() => { console.error('Isolated HTTP fixture bootstrap failed'); process.exitCode = 1 })
