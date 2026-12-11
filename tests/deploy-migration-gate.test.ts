import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')
const deployScript = read('scripts/deploy-production-git.sh').replaceAll('\r\n', '\n')
const deployWorkflow = read('.github/workflows/deploy.yml').replaceAll('\r\n', '\n')

test('默认生产部署保留原有 migration、通知完整性及状态核验顺序', () => {
  const buildStart = deployScript.indexOf('pnpm_run build')
  const skipStart = deployScript.indexOf('if [ "${db_mode}" = skip-db ]; then\n  log_step "6/8"')
  const fullStart = deployScript.indexOf('\nelse\n  log_step "5/8" "Stop legacy Web/Worker processes and establish the cross-instance maintenance drain"', skipStart)
  const fullEnd = deployScript.indexOf('\nfi\n}\n\natomic_switch()', fullStart)
  const migrationStart = deployScript.indexOf('pnpm_run prisma migrate deploy')
  const integrityStart = deployScript.indexOf('pnpm_run notification:integrity', migrationStart)
  const switchStep = deployScript.indexOf('log_step "7/8" "Atomically switch current and reload PM2"')
  const switchCall = deployScript.indexOf('atomic_switch "${release_dir}"', switchStep)
  const reloadCall = deployScript.indexOf('if ! reload_release_processes "${DEPLOY_SHA}"', switchStep)
  const healthStep = deployScript.indexOf('log_step "8/8" "Verify health and retain rollback releases"')
  const deployedShaWrite = deployScript.indexOf('mv -Tf -- "${deployed_sha_tmp}" "${release_dir}/.deployed-sha"')

  assert.ok(buildStart >= 0)
  assert.ok(skipStart > buildStart)
  assert.ok(fullStart > skipStart)
  assert.ok(fullEnd > fullStart)
  assert.ok(migrationStart > fullStart)
  assert.ok(integrityStart > migrationStart)
  assert.ok(switchStep > fullEnd)
  assert.ok(switchCall > switchStep)
  assert.ok(reloadCall > switchCall)
  assert.ok(healthStep > reloadCall)
  assert.ok(deployedShaWrite > healthStep)
  assert.match(deployScript, /set -Eeuo pipefail/)
  assert.match(deployScript, /pnpm_run prisma migrate deploy\r?\n[ \t]*pnpm_run exec tsx scripts\/check-instagram-lease-generation-migration\.ts after\r?\n[ \t]*assert_instagram_maintenance_drain_live\r?\n[ \t]*pnpm_run notification:integrity/)
  assert.ok(deployScript.indexOf('pnpm_run exec tsx scripts/check-instagram-lease-generation-migration.ts before', fullStart) < migrationStart)
  assert.match(deployScript, /printf '%s\\n' "\$\{DEPLOY_SHA\}" > "\$\{deployed_sha_tmp\}"/)
  assert.doesNotMatch(deployScript.slice(0, switchStep), /printf '%s\\n' "\$\{DEPLOY_SHA\}" > "\$\{release_dir\}\/\.deployed-sha"/)
  assert.match(deployScript.slice(skipStart, fullStart), /DATABASE MIGRATION: SKIPPED/)
  assert.match(deployScript.slice(skipStart, fullStart), /NOTIFICATION_INTEGRITY_EXECUTED=NO/)
  assert.match(deployScript, /deploy_skip_db_schema_guard "\$\{repo_dir\}" "\$\{previous_sha\}" "\$\{DEPLOY_SHA\}"/)
})

test('迁移失败时部署脚本不会在迁移前切换 current 或 reload PM2', () => {
  const migrationLine = deployScript.match(/^[ \t]*pnpm_run prisma migrate deploy[ \t]*$/m)
  assert.ok(migrationLine)
  assert.doesNotMatch(deployScript.slice(0, migrationLine!.index), /atomic_switch "\$\{release_dir\}"/)
  assert.doesNotMatch(deployScript.slice(0, migrationLine!.index), /pm2 (reload|start)/)
  assert.match(deployWorkflow, /cat scripts\/deploy-safety\.sh scripts\/deploy-production-git\.sh/)
  assert.doesNotMatch(deployWorkflow, /bootstrap_release|\.bootstrap-release/)
  assert.match(deployWorkflow, /refusing pre-migration bootstrap/)
})

test('通知完整性检测是只读的，并在空 Notification.type 存在时失败', () => {
  const integrity = read('scripts/check-notification-integrity.ts')
  const packageJson = JSON.parse(read('package.json')) as { scripts?: Record<string, string> }
  assert.match(integrity, /SELECT COUNT\(\*\)/)
  assert.match(integrity, /CAST\(\\`type\\` AS CHAR\)/)
  assert.match(integrity, /process\.exitCode = 1/)
  assert.doesNotMatch(integrity, /\b(INSERT|UPDATE|DELETE)\b/)
  assert.equal(packageJson.scripts?.['notification:integrity'], 'tsx scripts/check-notification-integrity.ts')
})
