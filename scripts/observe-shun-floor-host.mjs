#!/usr/bin/env node
// Read-only command. Intended for a reviewed same-job copy running under the
// existing production deployment lock. It never installs a floor or a permit.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { observeInitialShunFloorHost } from './shun-floor-install-offline.mjs'

const B1 = 'bbcd86d0a3f4ebe9f1ce89cb0b98275857b93bca'
const B2 = '0f83875b46d9e3aa437d0ae5f7a93cdc76045a5f'
const SHA = /^[a-f0-9]{40}$/
try {
  const [appDir, protectedSha, ...rest] = process.argv.slice(2)
  if (!appDir || !SHA.test(protectedSha ?? '') || rest.length || process.platform !== 'linux') {
    throw new Error('FLOOR_REVIEW_UNVERIFIED')
  }
  const root = resolve(appDir)
  const pinnedSchema = execFileSync('git', ['-C', resolve(root, 'repo'), 'show', B2 + ':prisma/schema.prisma'],
    { timeout: 10000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] })
  // These exact B1/B2 artifacts were separately deployed and tested. B2 changes
  // only the entry predicate and evidence tooling; never infer compatibility for
  // arbitrary future SHAs from this initial pair.
  const pairChangeList = execFileSync('git', ['-C', resolve(root, 'repo'), 'diff', '--name-only', '--no-renames', B1, B2, '--'],
    { encoding: 'utf8', timeout: 10000, maxBuffer: 8192, stdio: ['ignore', 'pipe', 'pipe'] })
  const expectedChanges = [
    'lib/shun-pack-runtime.ts',
    'lib/shun-pack-service-attestation.ts',
    'scripts/shun-floor-install-offline.mjs',
    'tests/shun-floor-install-offline.fixture.mjs',
    'tests/shun-floor-install-offline.test.ts',
    'tests/shun-pack-service-attestation.test.ts',
    '',
  ].join('\n')
  if (pairChangeList !== expectedChanges) throw new Error('FLOOR_ARTIFACT_UNVERIFIED')
  const expectedSchema = createHash('sha256').update(pinnedSchema).digest('hex')
  const observed = observeInitialShunFloorHost({ appDir: root, fd: 9,
    review: { protected: protectedSha, b1: B1, b2: B2, schemaDigest: expectedSchema } })
  console.log(JSON.stringify({ result: 'SHUN_FLOOR_READ_ONLY_VERIFIED', protocol: observed.protocol,
    protected: observed.protected, schemaDigest: observed.schemaDigest, previousSha: observed.b1.sha, activeSha: observed.b2.sha,
    runningWeb: observed.b2.runningWeb, runningWorker: observed.b2.runningWorker, dormant: observed.dark }))
} catch (error) {
  const code = error instanceof Error && /^FLOOR_[A-Z_]+$/.test(error.message) ? error.message : 'FLOOR_EVIDENCE_UNVERIFIED'
  console.error(code)
  process.exitCode = 1
}
