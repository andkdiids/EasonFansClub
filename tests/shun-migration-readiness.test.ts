import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { hasShunMigrationGrants, mysqlNameMode, shunDdlBlocker, tableNameMatches, type ShunDdlFacts } from '../scripts/check-shun-migration-readiness'

const G = ' TO `deployment`@`%`'
const valid: ShunDdlFacts = { version: '8.0.43', readOnly: 0, superReadOnly: 0, logBin: 1, trust: 1,
  engine: 'InnoDB', format: 'Dynamic', fulltext: 0, fields: 90, versions: 4 }

test('release grants must cover schema create/alter and the exact User trigger', () => {
  const base = 'GRANT CREATE, ALTER, SELECT, INSERT, UPDATE ON `ecfc`.*' + G
  const trigger = 'GRANT TRIGGER, REFERENCES ON `ecfc`.`User`' + G
  assert.equal(hasShunMigrationGrants([base, trigger], 'ecfc'), true)
  assert.equal(hasShunMigrationGrants(['GRANT ALL PRIVILEGES ON `ecfc`.*' + G], 'ecfc'), true)
  assert.equal(hasShunMigrationGrants([base, trigger.replace('ecfc', 'other')], 'ecfc'), false)
  assert.equal(hasShunMigrationGrants([base], 'ecfc'), false)
  assert.equal(hasShunMigrationGrants([base, trigger, 'REVOKE TRIGGER ON `ecfc`.* FROM `deployment`@`%`'], 'ecfc'), false)
  assert.equal(hasShunMigrationGrants(['GRANT SELECT ON `ecfc`.*' + G], 'ecfc'), false)
})

test('metadata and exact table grant follow the server name mode only', () => {
  const base = 'GRANT CREATE, ALTER, SELECT, INSERT, UPDATE ON `ecfc`.*' + G
  const trigger = 'GRANT TRIGGER, REFERENCES ON `ecfc`.`user`' + G
  assert.equal(hasShunMigrationGrants([base, trigger], 'ecfc', 0), false)
  assert.equal(hasShunMigrationGrants([base, trigger], 'ecfc', 1), true)
  assert.equal(hasShunMigrationGrants([base, trigger], 'ECFC', 2), true)
  assert.equal(hasShunMigrationGrants([base, trigger.replace('user', 'user_copy')], 'ecfc', 1), false)
  assert.equal(hasShunMigrationGrants([base, trigger, 'REVOKE TRIGGER ON `ecfc`.* FROM `deployment`@`%`'], 'ecfc', 1), false)
  assert.equal(tableNameMatches('shunexclusivechallenge', 'ShunExclusiveChallenge', 1), true)
  assert.equal(tableNameMatches('shunexclusivechallenge', 'ShunExclusiveChallenge', 0), false)
  assert.equal(tableNameMatches('ecfc/user_copy', 'ecfc/User', 2), false)
  assert.equal(mysqlNameMode(BigInt(0)), 0)
  assert.equal(mysqlNameMode(1), 1)
  assert.equal(mysqlNameMode(BigInt(2)), 2)
  for (const unknown of [undefined, null, '1', 3, NaN]) assert.throws(() => mysqlNameMode(unknown), /MYSQL_NAME_MODE_UNVERIFIED/)
})

test('metadata and binlog checks fail closed without leaking raw content', () => {
  assert.equal(shunDdlBlocker(valid), null)
  assert.equal(shunDdlBlocker({...valid, version:'8.4.1', versions:63, fields:1021}), null)
  assert.equal(shunDdlBlocker({...valid, trust:0}), 'TRIGGER_BINLOG_POLICY_UNVERIFIED')
  assert.equal(shunDdlBlocker({...valid, logBin:0, trust:0}), null)
  assert.equal(shunDdlBlocker({...valid, readOnly:1}), 'WRITER_UNVERIFIED')
  assert.equal(shunDdlBlocker({...valid, format:'Compressed'}), 'USER_TABLE_NOT_INSTANT_ELIGIBLE')
  assert.equal(shunDdlBlocker({...valid, fulltext:1}), 'USER_TABLE_NOT_INSTANT_ELIGIBLE')
  assert.equal(shunDdlBlocker({...valid, versions:64}), 'INSTANT_DICTIONARY_CAPACITY_UNVERIFIED')
  assert.equal(shunDdlBlocker({...valid, fields:1022}), 'INSTANT_DICTIONARY_CAPACITY_UNVERIFIED')
  assert.equal(shunDdlBlocker({...valid, versions:NaN}), 'INSTANT_DICTIONARY_CAPACITY_UNVERIFIED')
  assert.equal(shunDdlBlocker({...valid, version:'8.0.28'}), 'MYSQL_VERSION_UNVERIFIED')
})

test('preflight runs before stopping production services; User ALTER forbids a fallback', () => {
  const deploy = readFileSync('scripts/deploy-production-git.sh','utf8')
  assert.match(deploy, /migration:check:mysql\r?\n\s+pnpm_with_timeout 1m exec tsx scripts\/check-shun-migration-readiness\.ts\r?\n\s+stop_legacy_web_app\r?\n\s+stop_legacy_instagram_worker/)
  const sql = readFileSync('prisma/migrations/20261210204000_add_shun_exclusive_challenge/migration.sql','utf8')
  assert.match(sql, /ALTER TABLE `User` ADD COLUMN `shunEscrowHeadroom` INT NOT NULL DEFAULT 0, ALGORITHM=INSTANT;/)
})
