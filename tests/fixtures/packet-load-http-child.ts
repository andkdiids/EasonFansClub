import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'

const role = process.env.PACKET_LOAD_QA_CHILD
const packet = '/api/redemption-codes/packets'
const notifications = '/api/notifications/unread-count'

async function main() {
  assert.equal(process.env.PACKET_LOAD_QA_ACK, 'disposable-local-database')
  const db = new URL(process.env.DATABASE_URL || '')
  assert.equal(db.protocol, 'mysql:')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/redemption_packet_load_qa')
  assert.ok(role === 'edge' || role === 'notifications')
  const upstream = role === 'edge' ? new URL(process.env.PACKET_LOAD_QA_UPSTREAM || '') : null
  if (upstream) {
    assert.equal(upstream.protocol, 'http:')
    assert.equal(upstream.hostname, '127.0.0.1')
    assert.equal(upstream.pathname, '/')
    assert.ok(upstream.port)
  }
  const getUnread = role === 'notifications'
    ? (await import('../../app/api/notifications/unread-count/route')).GET
    : null
  let active = 0
  const server = createServer({ requestTimeout: 8_000, headersTimeout: 5_000 }, async (req, res) => {
    if (req.method === 'GET' && req.url === notifications && getUnread) {
      try {
        const headers = new Headers()
        for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value)
        const response = await getUnread(new Request('http://127.0.0.1' + notifications, { headers }))
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(Buffer.from(await response.arrayBuffer()))
      } catch {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end('{"code":"QA_ADAPTER_ERROR"}')
      }
      return
    }
    if (req.method !== 'POST' || req.url !== packet || !upstream) {
      res.writeHead(404, { Connection: 'close' })
      res.end()
      return
    }
    if (active >= 10) {
      req.resume()
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '3', 'Connection': 'close', 'X-QA-Admission': 'rejected' })
      res.end('{"ok":false,"code":"PACKET_BUSY"}')
      return
    }
    const length = Number(req.headers['content-length'])
    if (!Number.isSafeInteger(length) || length < 0 || length > 8192 || req.headers['transfer-encoding']) {
      res.writeHead(413, { Connection: 'close' })
      res.end()
      return
    }
    active++
    try {
      await new Promise<void>((resolve, reject) => {
        res.once('close', resolve)
        const outgoing = request(new URL(packet, upstream), {
          method: 'POST', agent: false,
          headers: {
            'content-length': length,
            'content-type': req.headers['content-type'] || 'application/json',
            authorization: req.headers.authorization || '',
            'x-ecfc-client-ip': req.headers['x-ecfc-client-ip'] || '',
          },
        }, result => {
          res.writeHead(result.statusCode || 502, { ...result.headers, 'X-QA-Admission': 'forwarded' })
          result.once('error', reject)
          result.pipe(res)
        })
        outgoing.once('error', reject)
        outgoing.setTimeout(26_000, () => outgoing.destroy(new Error('QA upstream timeout')))
        res.once('close', () => { if (!res.writableFinished) outgoing.destroy() })
        req.pipe(outgoing)
      })
    } catch {
      res.destroy()
    } finally {
      active--
    }
  })
  server.listen({ port: 0, host: '127.0.0.1', backlog: 2048 }, () => {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    process.send?.({ port: address.port })
  })
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
  process.disconnect?.()
})
