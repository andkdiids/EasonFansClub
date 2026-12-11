import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { hasShunPackServiceAttestation } from '../lib/shun-pack-service-attestation'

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
