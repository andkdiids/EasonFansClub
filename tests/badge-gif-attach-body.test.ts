import assert from 'node:assert/strict'
import { createServer, request as send } from 'node:http'
import test from 'node:test'
import { NodeNextRequest } from 'next/dist/server/base-http/node'
import { NextRequestAdapter } from 'next/dist/server/web/spec-extension/adapters/next-request'
import { isEmptyBadgeGifAttachBody } from '../lib/badge-gif-attach-body'

test('badge GIF apply handles real HTTP POST streams from the Next.js Node adapter', async () => {
  const server = createServer(async (incoming, response) => {
    const request = NextRequestAdapter.fromNodeNextRequest(
      new NodeNextRequest(incoming), AbortSignal.timeout(1000),
    )
    response.end(JSON.stringify([Boolean(request.body), await isEmptyBadgeGifAttachBody(request)]))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected an IPv4 test listener')
    const port = address.port
    async function post(headers: Record<string, string>, body?: string) {
      return new Promise<unknown>((resolve, reject) => {
        const req = send(`http://127.0.0.1:${port}/apply`, { method: 'POST', headers }, res => {
          let data = ''
          res.setEncoding('utf8')
          res.on('data', chunk => { data += chunk })
          res.on('end', () => resolve(JSON.parse(data)))
          res.on('error', reject)
        })
        req.on('error', reject)
        req.end(body)
      })
    }
    assert.deepEqual(await post({ 'Content-Length': '0' }), [true, true])
    assert.deepEqual(await post({ 'Content-Length': '1' }, 'a'), [true, false])
    assert.deepEqual(await post({ 'Transfer-Encoding': 'chunked' }, 'a'), [true, false])
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
