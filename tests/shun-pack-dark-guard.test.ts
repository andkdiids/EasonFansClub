import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { columnPhase, readColumnPhaseManifest } from '../scripts/check-shun-escrow-column-phase'
import { reviewedShunPackMigrations, verifyDarkShunLedger } from '../scripts/check-shun-pack-dark'

const column = [{ type: 'int', nullable: 'NO', initialValue: '0', extra: '' }]

// The launch-only preflight intentionally rejects migration history newer than the two scoped migrations.
async function readHistoricalDarkManifest() {
  const all = await readColumnPhaseManifest('prisma/migrations')
  const last = Object.keys(reviewedShunPackMigrations).at(-1)!
  return new Map([...all].filter(([name]) => name <= last))
}

test('dark preflight remains fail-closed with a later migration', async () => {
  const manifest = await readHistoricalDarkManifest()
  manifest.set('20991231000000_later_fixture', 'a'.repeat(64))
  assert.throws(() => verifyDarkShunLedger(manifest, [], column), /CANONICAL_UNVERIFIED/)
})

test('dark gate refuses missing A, extra pending, corrupt checksum, and any B attempt', async () => {
  const manifest = await readHistoricalDarkManifest()
  const b = Object.keys(reviewedShunPackMigrations)
  const baseline = [...manifest].filter(([name]) => !b.includes(name))
    .map(([name, checksum]) => ({ name, checksum, finished: true, rolledBack: false }))
  assert.equal(verifyDarkShunLedger(manifest, baseline, column), 'SOLE_REVIEWED_B_PENDING')
  assert.throws(() => verifyDarkShunLedger(manifest, baseline.filter(row => row.name !== columnPhase), []), /PHASE_A_NOT_APPLIED/)
  const notA = baseline.find(row => row.name !== columnPhase)!
  assert.throws(() => verifyDarkShunLedger(manifest, baseline.filter(row => row !== notA), column), /UNRELATED_MIGRATION_PENDING/)
  assert.throws(() => verifyDarkShunLedger(manifest, baseline.map(row => row.name === columnPhase
    ? { ...row, checksum: '0'.repeat(64) } : row), column), /LEDGER_UNVERIFIED/)
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline,
    { name: b[0], checksum: manifest.get(b[0])!, finished: false, rolledBack: true },
  ], column), /PRIOR_B_ATTEMPT/)
  assert.throws(() => verifyDarkShunLedger(new Map(manifest).set(b[0], '0'.repeat(64)), baseline, column), /CANONICAL_UNVERIFIED/)
  const applied = b.map(name => ({ name, checksum: manifest.get(name)!, finished: true, rolledBack: false }))
  assert.equal(verifyDarkShunLedger(manifest, [...baseline, ...applied], column), 'ALL_REVIEWED_B_APPLIED')
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline, applied[0]], column), /PRIOR_B_ATTEMPT/)
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline, ...applied, applied[0]], column), /PRIOR_B_ATTEMPT/)
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline, applied[0], { ...applied[1], finished: false }], column), /PRIOR_B_ATTEMPT/)
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline, applied[0], { ...applied[1], rolledBack: true }], column), /PRIOR_B_ATTEMPT/)
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline, applied[0], { ...applied[1], checksum: '0'.repeat(64) }], column), /PRIOR_B_ATTEMPT/)
  assert.throws(() => verifyDarkShunLedger(manifest, [...baseline, ...applied], []), /COLUMN_UNVERIFIED/)
})

test('app remained hard off and the explicit guard precedes process stops and DDL', () => {
  const runtime = readFileSync('lib/shun-pack-runtime-state.ts', 'utf8')
  assert.match(runtime, /process.env.NODE_ENV !== 'production' && process.env.SHUN_ITEM_PACK_ENABLED === 'true'/)
  const deployment = readFileSync('scripts/deploy-production-git.sh', 'utf8')
  const preflight = 'deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect'
  assert.match(deployment, /if \[ "\$\{shun_pack_dark\}" = true \]; then\s+database_migration_started=true\s+node scripts\/run-shun-column-prisma-group\.mjs 60000/)
  const stop = deployment.indexOf('  stop_legacy_web_app\n  stop_legacy_instagram_worker')
  const verify = deployment.indexOf(preflight)
  const reverify = deployment.indexOf(preflight, verify + 1)
  assert.ok(verify >= 0 && verify < reverify && reverify < stop)
  const lastCheck = deployment.indexOf(preflight, stop + 1)
  assert.match(deployment, /deploy_require_dark_pack_compatible_target "\$\{previous_target\}"/)
  assert.match(deployment, /deploy_skip_db_schema_guard "\$\{repo_dir\}" "\$\{previous_sha\}" "\$\{DEPLOY_SHA\}"/)
  assert.match(deployment, /if \[ "\$\{shun_pack_dark\}" = true \] && \[ "\$\{dark_pack_state\}" = ALL_REVIEWED_B_APPLIED \]; then[\s\S]+?db_mode=skip-db/)
  assert.ok(lastCheck > stop && lastCheck < deployment.indexOf('  database_migration_started=true'))
})

test('paired history stays permitted in both dark B states, not unknown or unmatched rows', async () => {
  const manifest = await readHistoricalDarkManifest()
  const b = Object.keys(reviewedShunPackMigrations)
  const { pinnedHistoricalRollbackNames } = await import('../scripts/check-shun-escrow-column-phase')
  const complete = (name: string) => ({ name, checksum: manifest.get(name)!, finished: true, rolledBack: false })
  const prior = [...manifest.keys()].filter(name => !b.includes(name)).map(complete)
  const rolled = pinnedHistoricalRollbackNames.map(name => ({ name, checksum: 'a'.repeat(64), finished: false, rolledBack: true }))
  for (const installed of [false, true]) {
    const ledger = [...rolled, ...prior, ...(installed ? b.map(complete) : [])]
    assert.equal(verifyDarkShunLedger(manifest, ledger, column), installed ? 'ALL_REVIEWED_B_APPLIED' : 'SOLE_REVIEWED_B_PENDING')
    assert.throws(() => verifyDarkShunLedger(manifest, ledger.filter(r => r.name !== rolled[0].name || r.rolledBack), column), /LEDGER_UNVERIFIED/)
    assert.throws(() => verifyDarkShunLedger(manifest, [...ledger, { ...rolled[0], name: '20260101000000_unknown_fixture' }], column), /LEDGER_UNVERIFIED/)
    assert.throws(() => verifyDarkShunLedger(manifest, ledger.filter(r => r.name !== columnPhase), []), /PHASE_A_NOT_APPLIED/)
  }
})
