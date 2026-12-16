import { createServer } from 'node:http'

const route = '/api/redemption-codes/packets'
const counters = { active: 0, claims: 0, lost: 0, peak: 0 }
function send(res, value, status = 200, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify(value))
}
createServer((req, res) => {
  if (process.env.PACKET_EDGE_REQUIRE_SYNTHETIC_AUTH === '1' && req.url === '/api/notifications/unread-count') {
    if (req.headers.authorization !== 'Bearer qa-synthetic-notification') { send(res, { code: 'UNAUTHENTICATED' }, 401); return }
    send(res, { count: 3, edgeIP: req.headers['x-ecfc-client-ip'] || null })
    return
  }
  send(res, { service: 'main-fixture', path: req.url, counters })
}).listen(3000, '127.0.0.1')
createServer(async (req, res) => {
  if (new URL(req.url, 'http://127.0.0.1').pathname !== route) { send(res, {}, 404); return }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const action = chunks.length ? JSON.parse(Buffer.concat(chunks)).action : ''
  if (action === 'break') {
    counters.lost++
    req.socket.destroy()
    return
  }
  if (action === 'upstream-503') { send(res, { code: 'AUTH_SERVICE_UNAVAILABLE' }, 503); return }
  if (action === 'inspect') {
    send(res, { url: req.url, authorization: req.headers.authorization, cookie: req.headers.cookie, origin: req.headers.origin, client: req.headers['x-ecfc-client-ip'], middleware: req.headers['x-middleware-subrequest'] || null, length: req.headers['content-length'] })
    return
  }
  counters.claims++
  counters.active++
  counters.peak = Math.max(counters.peak, counters.active)
  setTimeout(() => { counters.active--; send(res, { service: 'packet-fixture' }) }, 900)
}).listen(3012, '127.0.0.1')
