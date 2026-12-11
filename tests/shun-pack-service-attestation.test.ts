import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { canServiceExistingShunPack, hasShunPackServiceAttestation } from '../lib/shun-pack-service-attestation'
import { isShunPackRuntimeReady } from '../lib/shun-pack-runtime-state'

test('only exact regular certificate and source marker for the running release qualify', (t) => {
  const release = mkdtempSync(join(tmpdir(), 'shun-attestation-'))
  t.after(() => rmSync(release, { recursive: true, force: true }))
  const sha = '7'.repeat(40)
  const marker = join(release, 'scripts', 'shun-pack-dark.version')
  const certificate = join(release, '.shun-pack-servicing')
  mkdirSync(join(release, 'scripts'))
  writeFileSync(marker, 'shun-pack-dark-v1\n')
  assert.equal(hasShunPackServiceAttestation(release, sha), false)
  writeFileSync(certificate, 'shun-pack-servicing-v1 ' + sha + '\n')
  assert.equal(hasShunPackServiceAttestation(release, sha), true)
  assert.equal(hasShunPackServiceAttestation(release, '8'.repeat(40)), false)
  assert.equal(hasShunPackServiceAttestation(release, sha + '\n'), false)
  writeFileSync(certificate, 'shun-pack-servicing-v2 ' + sha + '\n')
  assert.equal(hasShunPackServiceAttestation(release, sha), false)
  writeFileSync(certificate, 'shun-pack-servicing-v1 ' + sha + '\n')
  rmSync(marker)
  assert.equal(hasShunPackServiceAttestation(release, sha), false)
})

test('a symlink cannot supply service evidence', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'shun-attestation-links-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const sha = '7'.repeat(40), real = join(root, 'elsewhere'), release = join(root, 'release')
  mkdirSync(real)
  mkdirSync(join(release, 'scripts'), { recursive: true })
  writeFileSync(join(release, 'scripts', 'shun-pack-dark.version'), 'shun-pack-dark-v1\n')
  const copied = join(real, 'valid-certificate')
  writeFileSync(copied, 'shun-pack-servicing-v1 ' + sha + '\n')
  try { symlinkSync(copied, join(release, '.shun-pack-servicing'), 'file') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return t.skip('filesystem does not allow file symlink fixtures')
    throw error
  }
  assert.equal(hasShunPackServiceAttestation(release, sha), false)
})

test('production servicing proof never opens purchase or new challenge entry', (t) => {
  const release = mkdtempSync(join(tmpdir(), 'shun-service-ready-'))
  const sha = '7'.repeat(40)
  const keys = ['NODE_ENV', 'DEPLOY_SHA', 'SHUN_ITEM_PACK_ENABLED'] as const
  const before = keys.map(key => [key, process.env[key]] as const)
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key]
      else Object.assign(process.env, { [key]: value })
    }
    rmSync(release, { recursive: true, force: true })
  })
  t.mock.method(process, 'cwd', () => release)
  Object.assign(process.env, { NODE_ENV: 'production', DEPLOY_SHA: sha, SHUN_ITEM_PACK_ENABLED: 'true' })
  mkdirSync(join(release, 'scripts'))
  writeFileSync(join(release, 'scripts', 'shun-pack-dark.version'), 'shun-pack-dark-v1\n')
  assert.equal(canServiceExistingShunPack(), false)
  writeFileSync(join(release, '.shun-pack-servicing'), 'shun-pack-servicing-v1 ' + sha + '\n')
  assert.equal(canServiceExistingShunPack(), true)
  assert.equal(isShunPackRuntimeReady(), false)
  Object.assign(process.env, { DEPLOY_SHA: '8'.repeat(40) })
  assert.equal(canServiceExistingShunPack(), false)
})
