#!/usr/bin/env bash
set -euo pipefail
. ./scripts/deploy-safety.sh
[ "$(deploy_parse_db_mode_arg)" = full ]
[ "$(deploy_parse_db_mode_arg --skip-db)" = skip-db ]
[ "$(deploy_parse_db_mode_arg --shun-column-only)" = shun-column-only ]
! deploy_parse_db_mode_arg --shun-column-only --skip-db
tmp="$(mktemp -d)"
state="$tmp/state"
trace="$tmp/trace"
marker="scripts/shun-escrow-column-only.version"
pin_file="scripts/shun-escrow-column-live-base.sha"
trap 'rm -f -- "$state" "$trace" "$tmp/phase-a-marker" "$tmp/phase-a-pin"; rmdir -- "$tmp"' EXIT
if [ -f scripts/shun-pack-dark.version ]; then
  [ ! -e "$marker" ] && [ ! -L "$marker" ] && [ ! -e "$pin_file" ] && [ ! -L "$pin_file" ]
  if deploy_require_shun_column_mode shun-column-only "$marker"; then exit 1; fi
  if deploy_require_dark_pack_commit_mode shun-column-only . HEAD; then exit 1; fi
  marker="$tmp/phase-a-marker"
  pin_file="$tmp/phase-a-pin"
  printf '%s\n' shun-escrow-column-only-v1 > "$marker"
  printf '%s\n' b5a5b6892f34d8322597e98a38aef4d2505a2e33 > "$pin_file"
fi
for ordinary in full skip-db; do
  ! deploy_require_shun_column_mode "$ordinary" "$marker"
done
! deploy_require_shun_column_mode shun-column-only scripts/nonexistent-phase-marker
deploy_require_shun_column_mode shun-column-only "$marker"

snapshot() {
  echo snapshot >> "$trace"
  if [ "${SHAPE:-valid}" = churn ] && [ "$(cat "$state")" = ALREADY_APPLIED ]; then
    echo 'different-pid'
  else
    echo 'old-web:pid-and-start old-worker:pid-and-start'
  fi
}
protected_head() {
  echo main >> "$trace"
  [ "${MAIN:-exact}" = exact ]
}
inspect() {
  echo inspect >> "$trace"
  [ "$(cat "$state")" != INCOMPLETE ] || return 1
  printf 'SHUN_ESCROW_COLUMN_PHASE=%s\n' "$(cat "$state")"
}
migrate() {
  echo migrate >> "$trace"
  if [ "${MDL:-free}" = blocked ]; then
    echo INCOMPLETE > "$state"
    return 124
  fi
  echo ALREADY_APPLIED > "$state"
}
run() {
  deploy_run_shun_column_only snapshot protected_head inspect migrate
}

echo SOLE_PENDING > "$state"; : > "$trace"
run
[ "$(tr '\n' ':' < "$trace")" = 'snapshot:main:inspect:main:migrate:inspect:snapshot:' ]
: > "$trace"; run
[ "$(tr '\n' ':' < "$trace")" = 'snapshot:main:inspect:snapshot:' ]
echo SOLE_PENDING > "$state"; : > "$trace"
! MAIN=moved run
[ "$(tr '\n' ':' < "$trace")" = 'snapshot:main:' ]
: > "$trace"; ! MDL=blocked run
[ "$(tr '\n' ':' < "$trace")" = 'snapshot:main:inspect:main:migrate:snapshot:' ]
: > "$trace"; ! run
[ "$(tr '\n' ':' < "$trace")" = 'snapshot:main:inspect:' ]
echo SOLE_PENDING > "$state"; : > "$trace"
! SHAPE=churn run
[ "$(tr '\n' ':' < "$trace")" = 'snapshot:main:inspect:main:migrate:inspect:snapshot:' ]

bash -n scripts/deploy-production-git.sh
grep -Fq 'flock -n 9' scripts/deploy-production-git.sh
grep -Fq 'deploy_require_expected_production_sha' scripts/deploy-production-git.sh
grep -Fq 'inputs.db_mode != '\''shun-column-only'\''' .github/workflows/deploy.yml
grep -Fq 'EXPLICIT_EXPECTED_LIVE_SHA' .github/workflows/deploy.yml
pin="$(cat -- "$pin_file")"
deploy_require_reviewed_shun_live_sha "$pin_file" "$pin"
! deploy_require_reviewed_shun_live_sha "$pin_file" "${pin:0:39}0"
rollback_verification="$(tr -d '\r' < .github/workflows/deploy.yml | awk '
  /name: Verify public SHA after guarded rollback/ { step=1; next }
  step && /^      - name:/ { exit }
  step && /^        run: \|/ { body=1; next }
  body && /^          / { print substr($0, 11); next }
  body && !/^[[:space:]]*$/ { exit }
')"
[[ "$rollback_verification" == *'Public endpoint now serves verified active SHA'* ]]
function curl() { printf '{"release":"%s"}\n' "$DEPLOY_SHA"; }
export -f curl
PRODUCTION_DOMAIN=rollback-fixture.invalid DEPLOY_SHA="$pin" \
  env -u DEPLOY_DB_MODE -u PREVIOUS_SHA bash -c "$rollback_verification"
echo 'SHUN_COLUMN_ONLY_DEPLOY_GUARDS=PASS'
