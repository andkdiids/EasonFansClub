import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { columnPhase, columnPhaseState, readColumnPhaseManifest } from '../scripts/check-shun-escrow-column-phase'

const before = '20261208000000_fixture'
const digest = 'b'.repeat(64)
const phaseDigest = 'c'.repeat(64)
const history = new Map([[before, digest], [columnPhase, phaseDigest]])
const known = { name: before, checksum: digest, finished: true, rolledBack: false }
const phase = { name: columnPhase, checksum: phaseDigest, finished: true, rolledBack: false }
const shaped = { type: 'int', nullable: 'NO', initialValue: '0', extra: '' }

test('only the reviewed migration is pending, or the fully recorded matching column already exists', () => {
  assert.equal(columnPhaseState(history, [known], []), 'SOLE_PENDING')
  assert.equal(columnPhaseState(history, [known, phase], [shaped]), 'ALREADY_APPLIED')
})

test('interrupted, unknown, duplicate, changed or rolled-back Phase-A rows fail closed', () => {
  for (const ledger of [
    [known, { ...phase, finished: false }],
    [known, { ...phase, finished: false, rolledBack: true }],
    [known, { ...phase, checksum: digest }],
    [known, { ...phase, name: '20261211000000_unknown' }],
    [known, phase, phase],
  ]) {
    assert.throws(() => columnPhaseState(history, ledger, []), /PHASE_A_LEDGER_UNVERIFIED/)
  }
  assert.throws(() => columnPhaseState(history, [], []), /PHASE_A_UNRELATED_MIGRATION_PENDING/)
})

test('present column without a completed ledger, wrong shape, or foreign pending manifest blocks', () => {
  assert.throws(() => columnPhaseState(history, [known], [shaped]), /PHASE_A_COLUMN_UNVERIFIED/)
  assert.throws(() => columnPhaseState(history, [known, phase], []), /PHASE_A_COLUMN_UNVERIFIED/)
  assert.throws(() => columnPhaseState(history, [known, phase], [{ ...shaped, type: 'int unsigned' }]), /PHASE_A_COLUMN_UNVERIFIED/)
  assert.throws(() => columnPhaseState(new Map([...history, ['20261211000000_other', digest]]), [known], []),
    /PHASE_A_CANONICAL_HISTORY_INVALID/)
})

test('the checked-in canonical history has the exact bounded INSTANT phase SQL', async () => {
  const manifest = await readColumnPhaseManifest('prisma/migrations')
  if (existsSync('scripts/shun-escrow-column-only.version')) {
    assert.equal([...manifest.keys()].at(-1), columnPhase)
  } else {
    assert.equal(existsSync('scripts/shun-pack-dark.version'), true, 'only explicit dark B may carry successors')
    assert.throws(() => columnPhaseState(manifest, [], []), /CANONICAL_HISTORY_INVALID/, 'cannot run A with B present')
  }
  assert.match(manifest.get(columnPhase) ?? '', /^[a-f0-9]{64}$/)
})
