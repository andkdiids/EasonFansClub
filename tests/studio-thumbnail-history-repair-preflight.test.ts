import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyStudioRepairVersioning, createStudioRepairPreflightHandler } from '../lib/studio/thumbnail-history-repair-preflight'

const url = 'https://app.example.invalid/api/admin/studio/thumbnail-repair/preflight'

test('Studio COS versioning metadata distinguishes the empty signed response from ambiguity and configured versions', () => {
  assert.equal(classifyStudioRepairVersioning({ statusCode: 200, VersioningConfiguration: {} }), 'never-versioned')
  for (const Status of ['Enabled', 'Suspended']) {
    assert.equal(classifyStudioRepairVersioning({ statusCode: 200, VersioningConfiguration: { Status } }), 'enabled-or-suspended')
  }
  for (const malformed of [null, { statusCode: 403, VersioningConfiguration: {} }, { statusCode: 200 },
    { statusCode: 200, VersioningConfiguration: [] }, { statusCode: 200, VersioningConfiguration: { Status: '' } }]) {
    assert.equal(classifyStudioRepairVersioning(malformed), 'unavailable')
  }
})

test('fixed Studio preflight accepts ordinary super-admin browser GET; denies cross-origin and other roles before metadata call', async () => {
  let roles = 0, reads = 0, originChecks = 0
  const handle = createStudioRepairPreflightHandler({
    rejectOrigin: request => { originChecks++; return request.headers.has('x-reject') ? new Response(null, { status: 403 }) : null },
    requireSuperAdmin: async request => {
      roles++
      const role = request.headers.get('x-qa-role')
      return role ? { user: { role }, response: null } : { user: null, response: new Response(null, { status: 401 }) }
    },
    readVersioning: async () => { reads++; return 'never-versioned' },
  })
  const hit = (headers: Record<string, string>, method = 'GET') => handle(new Request(url, { headers, method }))
  assert.equal((await hit({ 'x-qa-role': 'SUPER_ADMIN', 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await hit({ 'x-qa-role': 'SUPER_ADMIN', 'sec-fetch-site': 'same-site' })).status, 403)
  assert.equal((await hit({ 'x-qa-role': 'SUPER_ADMIN', origin: 'https://other.example.invalid' })).status, 403)
  assert.equal((await hit({ 'x-qa-role': 'SUPER_ADMIN', referer: 'https://other.example.invalid/page' })).status, 403)
  assert.equal((await hit({ 'x-qa-role': 'SUPER_ADMIN', origin: 'https://app.example.invalid', 'x-reject': '1' })).status, 403)
  assert.equal((await hit({ 'x-qa-role': 'SUPER_ADMIN' }, 'POST')).status, 405)
  assert.deepEqual([roles, reads, originChecks], [0, 0, 1])
  assert.equal((await hit({})).status, 401)
  assert.equal((await hit({ 'x-qa-role': 'ADMIN' })).status, 403)
  assert.equal(reads, 0)
  const ok = await hit({ 'x-qa-role': 'SUPER_ADMIN', 'sec-fetch-site': 'same-origin' })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await ok.json(), { versioning: 'never-versioned', privateCanaryVerified: false })
  assert.equal(reads, 1)
})

test('Studio metadata-only preflight never reveals raw provider errors or claims private proof', async () => {
  let mode = 'enabled-or-suspended'
  const handle = createStudioRepairPreflightHandler({
    rejectOrigin: () => null,
    requireSuperAdmin: async () => ({ user: { role: 'SUPER_ADMIN' }, response: null }),
    readVersioning: async () => {
      if (mode === 'throw') throw new Error('secret provider detail')
      return 'enabled-or-suspended'
    },
  })
  const rejected = await handle(new Request(url))
  assert.equal(rejected.status, 409)
  assert.deepEqual(await rejected.json(), { versioning: 'enabled-or-suspended', privateCanaryVerified: false })
  mode = 'throw'
  const failure = await handle(new Request(url))
  assert.equal(failure.status, 503)
  assert.equal(failure.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await failure.json(), { versioning: 'unavailable', privateCanaryVerified: false })
})
