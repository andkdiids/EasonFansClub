import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boundedRedemptionPacketDatabaseUrl, withRedemptionPacketDb, withRedemptionPacketDbRouting } from '../lib/redemption-packet-db-context'

test('packet connection cap replaces existing caps without relaxing TLS', () => {
  const url = new URL(boundedRedemptionPacketDatabaseUrl('mysql://fixture:fixture@localhost/iso_qa?sslaccept=strict&connection_limit=50&pool_timeout=45'))
  assert.equal(url.searchParams.get('connection_limit'), '4')
  assert.equal(url.searchParams.get('pool_timeout'), '2')
  assert.equal(url.searchParams.get('sslaccept'), 'strict')
  assert.throws(() => boundedRedemptionPacketDatabaseUrl('postgres://localhost/iso_qa'), /protocol/)
})

test('packet request routes reads and transactions to a separate client across concurrent awaits', async () => {
  const calls: string[] = []
  function client(name: string) {
    return {
      name,
      user: { findUnique: async () => { calls.push(name + ':auth'); return name } },
      rateLimitLog: { upsert: async () => { calls.push(name + ':rate'); return name } },
      async $transaction(work: (name: string) => string) {
        calls.push(this.name + ':transaction')
        return work(this.name)
      },
    }
  }
  const main = client('main')
  const route = withRedemptionPacketDbRouting(main)
  const packet = client('packet')
  const tasks = Array.from({ length: 50 }, () => withRedemptionPacketDb(packet, async () => {
    await Promise.resolve()
    assert.equal(await route.user.findUnique(), 'packet')
    assert.equal(await route.rateLimitLog.upsert(), 'packet')
    assert.equal(await route.$transaction(name => name), 'packet')
  }))
  assert.equal(await route.user.findUnique(), 'main')
  await Promise.all(tasks)
  await assert.rejects(withRedemptionPacketDb(packet, async () => { throw new Error('test') }), /test/)
  assert.equal(await route.$transaction(name => name), 'main')
  assert.equal(calls.filter(call => call.startsWith('packet:')).length, 150)
  assert.deepEqual(calls.filter(call => call.startsWith('main:')), ['main:auth', 'main:transaction'])
})

test('real public packet handlers fail closed with local 503 when activated with an invalid DB URL', async () => {
  const env = process.env
  const previousUrl = env.DATABASE_URL
  const previousIsolation = env.REDEMPTION_PACKET_DB_ISOLATION
  try {
    const route = await import('../app/api/redemption-codes/packets/route')
    env.DATABASE_URL = 'mysql://['
    env.REDEMPTION_PACKET_DB_ISOLATION = '1'
    for (const method of ['GET', 'POST'] as const) {
      const url = 'http://localhost/api/redemption-codes/packets'
      const response = await route[method](new Request(url, { method }))
      assert.equal(response.status, 503)
      assert.equal(response.headers.get('retry-after'), '3')
      assert.equal(response.headers.get('location'), null)
      assert.match(response.headers.get('content-type') ?? '', /application\/json/)
      assert.equal((await response.json()).code, 'PACKET_BUSY')
    }
  } finally {
    if (previousUrl === undefined) delete env.DATABASE_URL
    else env.DATABASE_URL = previousUrl
    if (previousIsolation === undefined) delete env.REDEMPTION_PACKET_DB_ISOLATION
    else env.REDEMPTION_PACKET_DB_ISOLATION = previousIsolation
  }
})
