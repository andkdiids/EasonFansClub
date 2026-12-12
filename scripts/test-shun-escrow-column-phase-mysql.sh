#!/usr/bin/env bash
set -euo pipefail
mode="${1:?require isolated MySQL identifier mode 0 or 1}"
[[ "$mode" == 0 || "$mode" == 1 ]]
repo="$(pwd -P)"
base="$(mktemp -d "${RUNNER_TEMP:?}/shun-phase-a.XXXXXXXX")"
container="ecfc-shun-phase-a-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}-$mode"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker run --rm -d --name "$container" -p 127.0.0.1:13306:3306 \
  -e MYSQL_ROOT_PASSWORD=phase-a-fixture-only mysql:8.0.46 --lower-case-table-names="$mode"
mysql=(mysql --protocol=TCP -h 127.0.0.1 -P 13306 -uroot -pphase-a-fixture-only)
for attempt in $(seq 1 60); do
  if "${mysql[@]}" -Ne 'SELECT 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
"${mysql[@]}" -Ne 'SELECT @@lower_case_table_names' | grep -Fx "$mode"
phase=20261210184000_add_shun_escrow_headroom_column
fixture=20261201000000_fixture_only
dir="$base/prisma"
mkdir -p "$dir/migrations/$fixture"
cat > "$dir/schema.prisma" <<'PRISMA'
datasource db {
  provider = "mysql"
  url      = env("DATABASE_URL")
}
model User {
  id     Int @id
  points Int @default(0)
}
PRISMA
printf 'provider = "mysql"\n' > "$dir/migrations/migration_lock.toml"
printf 'CREATE TABLE `User` (`id` INT PRIMARY KEY, `points` INT NOT NULL DEFAULT 0) ENGINE=InnoDB;\n' \
  > "$dir/migrations/$fixture/migration.sql"
prisma=( "$repo/node_modules/.bin/prisma" migrate deploy --schema "$dir/schema.prisma" )
inspect() {
  (cd "$base"; "$repo/node_modules/.bin/tsx" "$repo/scripts/check-shun-escrow-column-phase.ts")
}
historical=(
  20260815090000_add_song_ratings
  20260816120000_add_want_listen_game
  20260820140000_add_want_listen_session_exclusion
)
for i in "${!historical[@]}"; do
  name="${historical[i]}"
  mkdir "$dir/migrations/$name"
  printf 'CREATE TABLE fixture_history_%s (id INT PRIMARY KEY) ENGINE=InnoDB;\n' "$i" \
    > "$dir/migrations/$name/migration.sql"
done
for state in blocked success compat; do
  db="ecfc_phase_a_$state"
  "${mysql[@]}" -e "CREATE DATABASE $db"
  export DATABASE_URL="mysql://root:phase-a-fixture-only@127.0.0.1:13306/$db"
  "${prisma[@]}"
  "${mysql[@]}" "$db" -e 'INSERT INTO `User` (id, points) VALUES (1, 10)'
done
mkdir "$dir/migrations/$phase"
cp "$repo/prisma/migrations/$phase/migration.sql" "$dir/migrations/$phase/migration.sql"

db=ecfc_phase_a_blocked
export DATABASE_URL="mysql://root:phase-a-fixture-only@127.0.0.1:13306/$db"
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=SOLE_PENDING'
"${mysql[@]}" "$db" -e "START TRANSACTION; SELECT id FROM \`User\` WHERE id=1; SELECT GET_LOCK('shun_phase_fixture_holding',0); SELECT SLEEP(22); ROLLBACK" > "$base/lock-log" 2>&1 &
holder=$!
for attempt in $(seq 1 30); do
  if [[ "$("${mysql[@]}" -Ne "SELECT IS_USED_LOCK('shun_phase_fixture_holding') IS NOT NULL")" == 1 ]]; then break; fi
  sleep .2
done
test "$("${mysql[@]}" -Ne "SELECT IS_USED_LOCK('shun_phase_fixture_holding') IS NOT NULL")" = '1'
started=$SECONDS
if timeout 18s "${prisma[@]}" >"$base/timeout-log" 2>&1; then
  echo 'Guarded ALTER unexpectedly passed through the held MDL' >&2
  exit 1
fi
elapsed=$((SECONDS - started))
grep -Eiq '1205|Lock wait timeout exceeded' "$base/timeout-log"
(( elapsed >= 4 && elapsed < 17 ))
wait "$holder"
"${mysql[@]}" -Ne "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$db' AND COLUMN_NAME='shunEscrowHeadroom'" | grep -Fx 0
"${mysql[@]}" "$db" -Ne "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name='$phase' AND finished_at IS NULL AND rolled_back_at IS NULL" | grep -Fx 1
if snapshot=$(inspect 2>&1); then echo 'An interrupted ledger must not be retried' >&2; exit 1; fi
grep -Fx 'SHUN_ESCROW_COLUMN_PHASE_FAILED=PHASE_A_LEDGER_UNVERIFIED' <<< "$snapshot"
"${mysql[@]}" "$db" -e 'UPDATE `User` SET points=points+7 WHERE id=1'
"${mysql[@]}" "$db" -Ne 'SELECT points FROM `User` WHERE id=1' | grep -Fx 17

db=ecfc_phase_a_success
export DATABASE_URL="mysql://root:phase-a-fixture-only@127.0.0.1:13306/$db"
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=SOLE_PENDING'
"${prisma[@]}"
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=ALREADY_APPLIED'
"${mysql[@]}" "$db" -e 'UPDATE `User` SET points=points+7 WHERE id=1; INSERT INTO `User` (id,points) VALUES (2,9)'
"${mysql[@]}" "$db" -Ne 'SELECT CONCAT(points,":",shunEscrowHeadroom) FROM `User` WHERE id=1' | grep -Fx '17:0'
"${mysql[@]}" "$db" -Ne 'SELECT CONCAT(points,":",shunEscrowHeadroom) FROM `User` WHERE id=2' | grep -Fx '9:0'
"${mysql[@]}" "$db" -Ne "SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='$db'" | grep -Fx 0

# Inspect the same real loopback ledgers via the redacted reader, including byte typing.
export ECFC_PHASE_A_TEST_PRISMA="$dir/migrations"
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { PHASE, classify, inspect } from './.github/release/production-phase-a-redacted-diagnostic.mjs'
const migrations = process.env.ECFC_PHASE_A_TEST_PRISMA
const base = ['20260815090000_add_song_ratings', '20260816120000_add_want_listen_game', '20260820140000_add_want_listen_session_exclusion', '20261201000000_fixture_only']
const files = new Map([...base, PHASE].map(name => [name, {
  candidate: readFileSync(migrations + '/' + name + '/migration.sql'), live: null, oldId: null,
}]))
for (const [databaseName, expected] of [['ecfc_phase_a_success', 'ALREADY_APPLIED'], ['ecfc_phase_a_blocked', 'LEDGER_UNVERIFIED']]) {
  process.env.DATABASE_URL = 'mysql://root:phase-a-fixture-only@127.0.0.1:13306/' + databaseName
  const db = new PrismaClient({ log: [] })
  try {
    const { rows, columns } = await inspect(db, { databaseName })
    const report = classify(files, rows, columns)
    assert.equal(report.guard, expected)
    assert.equal(report.counts.DRIVER_BYTES_UNVERIFIED, undefined)
    if (expected === 'LEDGER_UNVERIFIED') assert.equal(report.counts.UNFINISHED, 1)
  } finally { await db.$disconnect() }
}
console.log('REDACTED_DIAGNOSTIC_LOOPBACK_MYSQL=PASS')
NODE

# Validate the reviewed exact-name exception with real Prisma migration ledger rows.
db=ecfc_phase_a_compat
export DATABASE_URL="mysql://root:phase-a-fixture-only@127.0.0.1:13306/$db"
for name in "${historical[@]}"; do
  "${mysql[@]}" "$db" -e "INSERT INTO _prisma_migrations (id, checksum, migration_name, rolled_back_at, applied_steps_count)
    VALUES (UUID(), REPEAT('a',64), '$name', NOW(), 0)"
done
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=SOLE_PENDING'
assert_rejected() {
  local evidence
  if evidence=$(inspect 2>&1); then echo 'Unexpected permissive historical check' >&2; exit 1; fi
  grep -Fx 'SHUN_ESCROW_COLUMN_PHASE_FAILED=PHASE_A_LEDGER_UNVERIFIED' <<< "$evidence"
}
name="${historical[0]}"
"${mysql[@]}" "$db" -e "UPDATE _prisma_migrations SET rolled_back_at=NULL WHERE migration_name='$name' AND checksum=REPEAT('a',64)"
assert_rejected
"${mysql[@]}" "$db" -e "UPDATE _prisma_migrations SET rolled_back_at=NOW() WHERE migration_name='$name' AND checksum=REPEAT('a',64)"
# Save the baseline canonical digest privately; it is a synthetic checksum only.
canonical=$("${mysql[@]}" "$db" -Ne "SELECT checksum FROM _prisma_migrations WHERE migration_name='$name' AND finished_at IS NOT NULL")
[[ "$canonical" =~ ^[a-f0-9]{64}$ ]]
"${mysql[@]}" "$db" -e "UPDATE _prisma_migrations SET checksum=REPEAT('b',64) WHERE migration_name='$name' AND finished_at IS NOT NULL"
assert_rejected
"${mysql[@]}" "$db" -e "UPDATE _prisma_migrations SET checksum='$canonical' WHERE migration_name='$name' AND finished_at IS NOT NULL"
"${mysql[@]}" "$db" -e "INSERT INTO _prisma_migrations (id, checksum, migration_name, rolled_back_at, applied_steps_count)
  VALUES (UUID(), REPEAT('c',64), '$name', NOW(), 0)"
assert_rejected
"${mysql[@]}" "$db" -e "DELETE FROM _prisma_migrations WHERE migration_name='$name' AND checksum=REPEAT('c',64)"
"${mysql[@]}" "$db" -e "INSERT INTO _prisma_migrations (id, checksum, migration_name, rolled_back_at, applied_steps_count)
  VALUES (UUID(), REPEAT('d',64), '20260101000000_unknown_fixture', NOW(), 0)"
assert_rejected
"${mysql[@]}" "$db" -e "DELETE FROM _prisma_migrations WHERE migration_name='20260101000000_unknown_fixture'"
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=SOLE_PENDING'
"${prisma[@]}"
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=ALREADY_APPLIED'
"${mysql[@]}" "$db" -Ne "SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NOT NULL AND checksum=REPEAT('a',64)" | grep -Fx 3
echo 'PHASE_A_EXACT_HISTORICAL_ROLLBACKS_MYSQL=PASS'
