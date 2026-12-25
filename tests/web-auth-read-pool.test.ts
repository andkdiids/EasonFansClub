import assert from 'node:assert/strict'
import test from 'node:test'
import { authReadDatabaseUrl, authReadPoolEnabled } from '../lib/auth-read-prisma'

test('reserved auth pool preserves DB identity and TLS while limiting capacity and wait', () => {
  const source = new URL('mysql://fixture:synthetic@127.0.0.1:3306/fixture?sslaccept=strict&sslcert=fixture.pem&connection_limit=9&pool_timeout=10&connect_timeout=4')
  const target = new URL(authReadDatabaseUrl(source.toString()))
  for (const key of ['protocol', 'host', 'username', 'password', 'pathname'] as const) assert.equal(target[key], source[key])
  for (const key of ['sslaccept', 'sslcert', 'connect_timeout']) assert.equal(target.searchParams.get(key), source.searchParams.get(key))
  assert.equal(target.searchParams.get('connection_limit'), '3')
  assert.equal(target.searchParams.get('pool_timeout'), '2')
  assert.throws(() => authReadDatabaseUrl('invalid-fixture'), { message: 'Invalid authentication read database configuration' })
  assert.equal(authReadPoolEnabled({}), false)
  assert.equal(authReadPoolEnabled({ WEB_AUTH_READ_POOL_V1: '0' }), false)
  assert.equal(authReadPoolEnabled({ WEB_AUTH_READ_POOL_V1: '1' }), true)
  assert.equal(authReadPoolEnabled({ WEB_AUTH_READ_POOL_V1: '1', REDEMPTION_PACKET_HTTP_RUNTIME: '1' }), false)
})
