#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]]
repo="$(pwd -P)"
old_sha="$(cat scripts/shun-escrow-column-live-base.sha)"
[[ "$old_sha" =~ ^[0-9a-f]{40}$ ]]
base="$(mktemp -d "${RUNNER_TEMP:?}/shun-old-http.XXXXXXXX")"
old="$base/old"
fixture="$base/fixture"
container="ecfc-shun-old-http-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
server_pid=""
stop_old() {
  if [[ -n "$server_pid" ]]; then
    kill -TERM -- "-$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
    server_pid=""
  fi
}
cleanup() {
  local status=$?
  stop_old
  docker rm -f "$container" >/dev/null 2>&1 || true
  if (( status != 0 )); then tail -70 "$base/old-http.log" 2>/dev/null || true; fi
}
trap cleanup EXIT

mkdir -p "$old" "$fixture/prisma/migrations/20261201000000_fixture_only"
git fetch --no-tags --depth=1 origin "$old_sha"
git archive "$old_sha" | tar -x -C "$old"
cp "$repo/tests/shun-escrow-column-old-http.fixture.ts" "$old/tests/"
cp "$old/prisma/schema.prisma" "$fixture/prisma/schema.prisma"
if grep -Fq shunEscrowHeadroom "$old/prisma/schema.prisma"; then
  echo 'old fixture unexpectedly contains the new column' >&2; exit 1
fi
(cd "$old"; pnpm install --frozen-lockfile; pnpm exec prisma generate)
docker run --rm -d --name "$container" -p 127.0.0.1:13306:3306 \
  -e MYSQL_ROOT_PASSWORD=phase-a-old-http-fixture-only mysql:8.0.46 --lower-case-table-names=1
mysql=(mysql --protocol=TCP -h 127.0.0.1 -P 13306 -uroot -pphase-a-old-http-fixture-only)
for attempt in $(seq 1 60); do
  if "${mysql[@]}" -Ne 'SELECT 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
"${mysql[@]}" -Ne 'SELECT @@lower_case_table_names' | grep -Fx 1
"${mysql[@]}" -e 'CREATE DATABASE ecfc_phase_a_old_http CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
export DATABASE_URL=mysql://root:phase-a-old-http-fixture-only@127.0.0.1:13306/ecfc_phase_a_old_http
export JWT_SECRET=phase-a-old-http-ci-only-session-fixture MOBILE_ACCESS_TOKEN_SECRET=phase-a-old-http-ci-only-mobile-fixture
export SHUN_ITEMS_ENABLED=false NEXT_TELEMETRY_DISABLED=1
pdir="$fixture/prisma"
printf 'provider = "mysql"\n' > "$pdir/migrations/migration_lock.toml"
pnpm exec prisma migrate diff --from-empty --to-schema-datamodel "$pdir/schema.prisma" --script \
  > "$pdir/migrations/20261201000000_fixture_only/migration.sql"
pnpm exec prisma migrate deploy --schema "$pdir/schema.prisma"

start_old() {
  (
    cd "$old"
    exec setsid node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3126
  ) >>"$base/old-http.log" 2>&1 &
  server_pid=$!
  for attempt in $(seq 1 90); do
    if [[ "$(curl --max-time 10 -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3126/api/shun-master/status || true)" == 401 ]]; then
      return 0
    fi
    kill -0 "$server_pid"
    sleep 1
  done
  echo 'old authenticated route did not become ready' >&2
  return 1
}
request_old() {
  local phase=$1
  (cd "$old"; pnpm exec tsx tests/shun-escrow-column-old-http.fixture.ts)
  printf 'OLD_APP_HTTP_PHASE=%s\n' "$phase"
}

start_old
request_old BEFORE
phase=20261210184000_add_shun_escrow_headroom_column
mkdir "$pdir/migrations/$phase"
cp "$repo/prisma/migrations/$phase/migration.sql" "$pdir/migrations/$phase/migration.sql"
inspect() {
  (cd "$fixture"; "$repo/node_modules/.bin/tsx" "$repo/scripts/check-shun-escrow-column-phase.ts")
}
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=SOLE_PENDING'
running_before=$server_pid
pnpm exec prisma migrate deploy --schema "$pdir/schema.prisma"
inspect | grep -Fx 'SHUN_ESCROW_COLUMN_PHASE=ALREADY_APPLIED'
test "$server_pid" = "$running_before"
kill -0 "$running_before"
request_old AFTER_SAME_PROCESS
stop_old
start_old
test "$server_pid" != "$running_before"
request_old AFTER_OLD_ARTIFACT_RESTART
"${mysql[@]}" ecfc_phase_a_old_http -Ne 'SELECT COUNT(*) FROM `User` WHERE shunEscrowHeadroom <> 0' | grep -Fx 0
