import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { verifySpecialPrescriptionPreflight } from '../scripts/special-prescription-production-preflight.mjs'

function mock(counts) {
  const sql = []
  return { sql, db: { async $queryRaw(strings, ...values) {
    assert.deepEqual(values, [])
    const query = strings.join('')
    assert.match(query.trim(), /^SELECT\s/u)
    sql.push(query)
    const value = counts.shift()
    if (value instanceof Error) throw value
    return value
  } } }
}
test('read-only first enable requires both exact applied migrations and empty Beijing current/future schedules', async () => {
  const env = mock([[{migrationCount: 2n}], [{scheduledCount: 0n}]])
  assert.deepEqual(await verifySpecialPrescriptionPreflight(env.db), {migrations: 2, currentOrFutureEnabledOrLocked: 0})
  assert.match(env.sql[0], /20261219141500_special_daily_prescription.+20261219141600_preserve_special_prescription_rolls/u)
  assert.match(env.sql[0], /finished_at IS NOT NULL AND rolled_back_at IS NULL/u)
  assert.match(env.sql[1], /enabled = TRUE OR lockedAt IS NOT NULL/u)
  assert.match(env.sql[1], /UTC_TIMESTAMP\(\), INTERVAL 8 HOUR/u)
})
test('partial, unknown, and uncertain state deny rather than permitting enable', async () => {
  for (const counts of [[[{migrationCount:1n}]], [[], [{scheduledCount:0n}]], [[{migrationCount:2n}], [{scheduledCount:1n}]], [[{migrationCount:2n}], []], [new Error('timeout')]]) {
    await assert.rejects(verifySpecialPrescriptionPreflight(mock(counts).db))
  }
})
test('official first activation is explicit and preflight completes before atomic switch', () => {
  const deploy = readFileSync('scripts/deploy-production-git.sh', 'utf8')
  const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8')
  assert.match(deploy, /FIRST_SPECIAL_PRESCRIPTION_ENABLE:-0/u)
  assert.match(deploy, /db_mode" = skip-db/u)
  assert.match(deploy, /8ab5d9fd8d7f1395d4ccbc800d60656b301a59c9/u)
  assert.match(deploy, /SPECIAL_PRESCRIPTION_FLAG_PREFLIGHT=PASS"\s+fi\s+atomic_switch/u)
  assert.match(deploy, /SPECIAL_PRESCRIPTION_WEB_FLAG/u)
  assert.match(workflow, /first_special_prescription_enable:[\s\S]*?default: false/u)
  assert.match(workflow, /FIRST_SPECIAL_PRESCRIPTION_ENABLE" == 1[\s\S]*?workflow_dispatch[\s\S]*?skip-db/u)
})
