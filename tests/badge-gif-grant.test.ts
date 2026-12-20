import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readBadgeGifGrant } from '../lib/badge-gif-grant'

const url = () => process.platform === 'win32'
  ? '\\\\.\\pipe\\ecfc-gif-qa-' + randomUUID()
  : join(tmpdir(), 'gif-' + randomUUID() + '.sock')
const now = () => 12345
const grant = { secretId: 'fake', secretKey: 'fake-only', token: 'fake-token', expiresAt: 12345 + 1800 }
async function withServer(payload: string, run: (path: string) => Promise<void>) {
  const path = url()
  const server = createServer(socket => socket.end(payload))
  await new Promise<void>(resolve => server.listen(path, resolve))
  try { await run(path) } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}

test('reads a short-lived grant through local IPC', async () => {
  await withServer(JSON.stringify(grant), async p => assert.deepEqual(await readBadgeGifGrant(p, now), grant))
})
for (const [name, payload] of [
  ['expiry', JSON.stringify({ ...grant, expiresAt: now() + 5 })],
  ['unexpected fields', JSON.stringify({ ...grant, source: 'unexpected' })],
  ['invalid payload', '{'],
  ['oversized response', 'x'.repeat(8193)],
]) test('rejects ' + name, async () => {
  await withServer(payload, async p => assert.rejects(readBadgeGifGrant(p, now), { message: 'BADGE_GIF_STORAGE_AUTH_UNAVAILABLE' }))
})
test('an unavailable socket cannot fall back to another credential', async () => {
  await assert.rejects(readBadgeGifGrant(url(), now), { message: 'BADGE_GIF_STORAGE_AUTH_UNAVAILABLE' })
})
