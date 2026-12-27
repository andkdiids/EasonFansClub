#!/usr/bin/env bash

# Shared, side-effect-small primitives for the production deploy and rollback
# scripts. Keep these functions independently testable with temporary dirs.

deploy_parse_db_mode_arg() {
  case "$#" in
    0) printf 'full\n' ;;
    1)
      case "$1" in
        --skip-db) printf 'skip-db\n' ;;
        --shun-column-only) printf 'shun-column-only\n' ;;
        --shun-pack-dark) printf 'shun-pack-dark\n' ;;
        *) return 2 ;;
      esac
      ;;
    *) return 2 ;;
  esac
}

deploy_require_dark_pack_commit_mode() {
  local mode="$1" repository="$2" commit="$3" marker entry version
  marker=scripts/shun-pack-dark.version
  entry="$(git -C "$repository" ls-tree "$commit" -- "$marker")" || return 1
  if [ -z "$entry" ]; then
    [ "$mode" != shun-pack-dark ]
    return
  fi
  [ "$mode" = shun-pack-dark ] && [[ "$entry" == '100644 blob '* ]] || return 1
  version="$(git -C "$repository" show "$commit:$marker")" || return 1
  [ "$version" = 'shun-pack-dark-v1' ]
}

# Never print raw Prisma output: connection errors can contain endpoints and
# drift summaries can name objects outside the reviewed repository. On failure
# emit only the exit status, an allowlisted error code and known schema models.
deploy_report_shun_schema_diff_failure() {
  local status="$1" schema="$2" line code=''
  local code_re='^Error:[[:space:]]+(P[0-9]{4})([^a-zA-Z0-9]|$)'
  printf 'SHUN_PACK_SCHEMA_DIFF_EXIT=%s\n' "$status"
  if [ "$status" -ne 2 ]; then
    while IFS= read -r line; do
      if [[ "$line" =~ $code_re ]]; then
        case "${BASH_REMATCH[1]}" in
          P1000|P1001|P1002|P1003|P1010|P1011|P1012|P1013|P1017|P3000|P3005|P3014|P3018|P4001)
            code="${BASH_REMATCH[1]}"; break ;;
        esac
      fi
    done
    printf 'SHUN_PACK_SCHEMA_DIFF_ERROR=%s\n' "${code:-UNCLASSIFIED}"
    return 0
  fi
  awk '
    FNR == NR {
      if (($1 == "model" || $1 == "enum") && $2 ~ /^[A-Za-z_][A-Za-z0-9_]*$/) known[$2] = 1
      next
    }
    /^\[[+*-]\][[:space:]]/ {
      count++
      for (i = 3; i <= NF; i++) {
        name = $i
        gsub(/[^A-Za-z0-9_]/, "", name)
        if (name in known && !seen[name]++ && reported < 24) {
          printf "SHUN_PACK_SCHEMA_DIFF_OBJECT=%s\n", name
          reported++
        }
      }
    }
    END { printf "SHUN_PACK_SCHEMA_DIFF_HEADINGS=%d\n", count }
  ' "$schema" -
}

deploy_run_dark_pack_preflight() {
  local verify_head="$1" inspect="$2" observed
  "$verify_head" || return 1
  observed="$("$inspect")" || return 1
  case "$observed" in
    SHUN_PACK_DARK=SOLE_REVIEWED_B_PENDING|SHUN_PACK_DARK=ALL_REVIEWED_B_APPLIED) ;;
    *) return 1 ;;
  esac
  "$verify_head" || return 1
  printf '%s\n' "${observed#SHUN_PACK_DARK=}"
}

# Only an actual compatible release can be the immediate rollback target of
# dark B2. This is not a permanent activation or a generic rollback policy.
deploy_require_dark_pack_compatible_target() {
  local target="$1" sha
  [ -f "$target/.deployed-sha" ] && [ ! -L "$target/.deployed-sha" ] || return 1
  sha="$(cat -- "$target/.deployed-sha")" || return 1
  cmp -s -- "$target/.deployed-sha" <(printf '%s\n' "$sha") || return 1
  deploy_verify_dark_pack_servicing "$target" "$sha"
}

deploy_has_dark_pack_marker() {
  local target="$1" marker="$1/scripts/shun-pack-dark.version"
  [ -d "$target" ] && [ ! -L "$target" ] && [ -d "$target/scripts" ] && [ ! -L "$target/scripts" ] &&
    [ -f "$marker" ] && [ ! -L "$marker" ] &&
    cmp -s -- "$marker" <(printf 'shun-pack-dark-v1\n')
}

deploy_verify_dark_pack_servicing() {
  local target="$1" sha="$2" certificate="$1/.shun-pack-servicing"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] && deploy_has_dark_pack_marker "$target" &&
    [ -f "$certificate" ] && [ ! -L "$certificate" ] &&
    cmp -s -- "$certificate" <(printf 'shun-pack-servicing-v1 %s\n' "$sha")
}

# The locked deploy calls this only after verifying the final database state.
deploy_issue_dark_pack_servicing() (
  local target="$1" sha="$2" temporary
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] && deploy_has_dark_pack_marker "$target" || return 1
  temporary="$(mktemp "$target/.shun-pack-servicing.XXXXXX")" || return 1
  trap 'rm -f -- "$temporary"' EXIT
  printf 'shun-pack-servicing-v1 %s\n' "$sha" > "$temporary" && chmod 0444 -- "$temporary" &&
    ln -T -- "$temporary" "$target/.shun-pack-servicing" &&
    deploy_verify_dark_pack_servicing "$target" "$sha"
)

deploy_require_reviewed_shun_live_sha() {
  local pin="$1" expected="$2" reviewed
  [ -f "$pin" ] && [ ! -L "$pin" ] || return 1
  reviewed="$(cat -- "$pin")" || return 1
  [[ "$reviewed" =~ ^[0-9a-f]{40}$ && "$reviewed" = "$expected" ]]
}

deploy_require_shun_column_mode() {
  local mode="$1" marker="$2"
  if [ -e "$marker" ] || [ -L "$marker" ]; then
    [ "$mode" = shun-column-only ] && [ -f "$marker" ] && [ ! -L "$marker" ] &&
      [ "$(cat -- "$marker")" = 'shun-escrow-column-only-v1' ]
  else
    [ "$mode" != shun-column-only ]
  fi
}

# Callbacks bind all reads and writes to the same verified release environment.
# There is no recovery write, retry, or schema fallback in this phase.
deploy_run_shun_column_only() {
  local snapshot="$1" protected_head="$2" inspect="$3" migrate="$4" before after phase
  before="$("$snapshot")" || return 1
  [ -n "$before" ] || return 1
  "$protected_head" || return 1
  phase="$("$inspect")" || return 1
  case "$phase" in
    SHUN_ESCROW_COLUMN_PHASE=ALREADY_APPLIED) ;;
    SHUN_ESCROW_COLUMN_PHASE=SOLE_PENDING)
      "$protected_head" || return 1
      if ! "$migrate"; then
        after="$("$snapshot")" || after=
        if [ "$after" = "$before" ]; then echo 'SHUN_COLUMN_PREVIOUS_PROCESSES=UNCHANGED'; fi
        echo 'SHUN_COLUMN_ONLY_RESULT=MIGRATION_OUTCOME_REQUIRES_REVIEW' >&2
        return 1
      fi
      if ! phase="$("$inspect")" || [ "$phase" != SHUN_ESCROW_COLUMN_PHASE=ALREADY_APPLIED ]; then
        echo 'SHUN_COLUMN_ONLY_RESULT=MIGRATION_OUTCOME_REQUIRES_REVIEW' >&2
        return 1
      fi
      ;;
    *) return 1 ;;
  esac
  if ! after="$("$snapshot")" || [ "$before" != "$after" ]; then
    echo 'SHUN_COLUMN_ONLY_RESULT=APPLIED_BUT_PROCESS_IDENTITY_UNVERIFIED' >&2
    return 1
  fi
  echo 'SHUN_COLUMN_PREVIOUS_PROCESSES=UNCHANGED'
  echo 'SHUN_COLUMN_ONLY_RESULT=APPLIED'
}

deploy_skip_db_schema_guard() {
  local repo_dir="$1" baseline_sha="$2" target_sha="$3" diff_status
  if ! git -C "${repo_dir}" cat-file -e "${baseline_sha}^{commit}" 2>/dev/null ||
     ! git -C "${repo_dir}" cat-file -e "${target_sha}^{commit}" 2>/dev/null ||
     ! git -C "${repo_dir}" merge-base --is-ancestor "${baseline_sha}" "${target_sha}" 2>/dev/null; then
    echo "Cannot verify a safe production baseline for --skip-db; refusing deployment." >&2
    return 1
  fi

  if git -C "${repo_dir}" diff --quiet "${baseline_sha}" "${target_sha}" -- \
    ':(glob)**/schema.prisma' \
    ':(glob)**/schema.*.prisma' \
    ':(glob)**/migrations/**' \
    ':(glob)**/migration_lock.toml' \
    ':(glob)**/migration-history.json' \
    ':(glob)**/prisma.config.*' \
    ':(glob)**/*.sql'; then
    return 0
  else
    diff_status=$?
  fi

  if [ "${diff_status}" -eq 1 ]; then
    echo "Cannot use --skip-db because this release contains database schema/migration changes." >&2
  else
    echo "Unable to inspect schema/migration changes; refusing --skip-db." >&2
  fi
  return 1
}

deploy_create_db_maintenance_hold() {
  local marker_file="$1" release_sha="$2" temporary_file
  [[ "${release_sha}" =~ ^[0-9a-f]{40}$ ]] || return 1
  if [ -e "${marker_file}" ] || [ -L "${marker_file}" ]; then
    echo "Database-maintenance hold already exists; refusing to replace it." >&2
    return 1
  fi
  temporary_file="${marker_file}.tmp.$$"
  if ! (umask 077; set -o noclobber; printf '%s\n' "${release_sha}" > "${temporary_file}"); then
    echo "Unable to create a private database-maintenance hold file." >&2
    return 1
  fi
  chmod 600 -- "${temporary_file}" || { rm -f -- "${temporary_file}"; return 1; }
  if ! ln -T -- "${temporary_file}" "${marker_file}"; then
    rm -f -- "${temporary_file}"
    echo "Unable to atomically create the database-maintenance hold file." >&2
    return 1
  fi
  if ! rm -f -- "${temporary_file}"; then
    deploy_remove_db_maintenance_hold "${marker_file}" "${release_sha}" || true
    return 1
  fi
  if [ -f "${marker_file}" ] && [ ! -L "${marker_file}" ] &&
     [ "$(cat -- "${marker_file}" 2>/dev/null || true)" = "${release_sha}" ]; then
    return 0
  fi
  deploy_remove_db_maintenance_hold "${marker_file}" "${release_sha}" || true
  return 1
}

deploy_remove_db_maintenance_hold() {
  local marker_file="$1" release_sha="$2" marker_contents
  if [ ! -e "${marker_file}" ] && [ ! -L "${marker_file}" ]; then return 0; fi
  if [ -L "${marker_file}" ] || [ ! -f "${marker_file}" ]; then
    echo "Refusing to remove an unexpected database-maintenance hold path." >&2
    return 1
  fi
  marker_contents="$(cat -- "${marker_file}" 2>/dev/null || true)"
  if [ "${marker_contents}" != "${release_sha}" ]; then
    echo "Refusing to remove a database-maintenance hold owned by another release." >&2
    return 1
  fi
  rm -- "${marker_file}"
}

deploy_normalize_path() {
  local value="${1:-}"
  value="${value% (deleted)}"
  if [ -e "$value" ]; then
    readlink -f -- "$value" 2>/dev/null || printf '%s' "$value"
  else
    printf '%s' "$value"
  fi
}

deploy_is_release_child() {
  local target="$1" releases_dir="$2" relative
  case "$target" in
    "$releases_dir"/*) ;;
    *) return 1 ;;
  esac
  relative="${target#"$releases_dir"/}"
  case "$relative" in
    ""|.|..|*/*) return 1 ;;
  esac
  [ -d "$target" ] || return 1
  local resolved_root resolved_target
  resolved_root="$(readlink -f -- "$releases_dir" 2>/dev/null || true)"
  resolved_target="$(readlink -f -- "$target" 2>/dev/null || true)"
  [ -n "$resolved_root" ] && [ -n "$resolved_target" ] || return 1
  case "$resolved_target" in
    "$resolved_root"/*) ;;
    *) return 1 ;;
  esac
  local resolved_relative="${resolved_target#"$resolved_root"/}"
  case "$resolved_relative" in */*) return 1 ;; esac
  [ -n "$resolved_relative" ]
}

deploy_current_target() {
  readlink -f -- "$1" 2>/dev/null || true
}

# Call only after acquiring the deployment lock, and retain that lock through
# build, switch, verification and recovery. This is not a preflight snapshot.
deploy_require_expected_production_sha() {
  local current_link="$1" releases_dir="$2" expected_sha="$3" target actual_sha
  [[ "$expected_sha" =~ ^[0-9a-f]{40}$ ]] || {
    echo "EXPECTED_PRODUCTION_SHA must be a full lowercase Git SHA." >&2
    return 1
  }
  target="$(deploy_current_target "$current_link")"
  deploy_is_release_child "$target" "$releases_dir" || {
    echo "Current release is not a valid direct release directory." >&2
    return 1
  }
  [ -s "$target/.deployed-sha" ] || return 1
  actual_sha="$(cat -- "$target/.deployed-sha")"
  actual_sha="${actual_sha%$'\r'}"
  [[ "$actual_sha" =~ ^[0-9a-f]{40}$ ]] && [ "$actual_sha" = "$expected_sha" ] || {
    echo "PRODUCTION_SHA_CHANGED: locked current does not match EXPECTED_PRODUCTION_SHA; no deployment changes allowed." >&2
    return 1
  }
  printf '%s\n' "$target"
}

deploy_release_pm2_names() {
  # These are the only ECFC release processes. The worker handles SIGTERM by
  # finishing its bounded run and then exiting; never use a global PM2 action.
  [ "$1" = "easonfansclub" ] || return 78
  printf '%s\n' "$1"
  printf '%s\n' "instagram-sync-worker"
}

deploy_run_pm2_reload() {
  local app_name="$1" duration="$2"
  shift 2
  case "$app_name:$duration" in
    easonfansclub:*) ;;
    instagram-sync-worker:8m) ;;
    *)
      echo "Refusing automatic PM2 operation for ${app_name} with timeout ${duration}." >&2
      return 78
      ;;
  esac
  timeout --foreground --signal=TERM --kill-after=30s "$duration" "$@"
}

deploy_migration_status_is_up_to_date() {
  grep -Fq 'Database schema is up to date!' <<<"${1:-}"
}

deploy_atomic_switch() {
  local target="$1" current_link="$2" releases_dir="$3"
  deploy_is_release_child "$target" "$releases_dir" || {
    echo "Refusing to point current outside a direct release child: $target" >&2
    return 1
  }
  local temporary_link="${current_link}.tmp.$$.$RANDOM"
  rm -f -- "$temporary_link"
  ln -s -- "$target" "$temporary_link"
  mv -Tf -- "$temporary_link" "$current_link"
}

# Return 0 when PM2's serialized process list references a release, 1 when it
# does not, and 2 for malformed input. The JSON is consumed on stdin and never
# printed, since PM2's payload includes process environment values.
deploy_pm2_json_references_release() {
  local target="$1"
  node -e '
    const path = require("node:path");
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => input += chunk);
    process.stdin.on("end", () => {
      try {
        const target = path.resolve(process.argv[1]);
        const entries = JSON.parse(input);
        for (const entry of entries) {
          const env = entry.pm2_env || {};
          const pid = Number(entry.pid || env.pid || 0);
          if (["stopped", "errored"].includes(env.status) || pid <= 0) continue;
          const refs = [env.pm_cwd, env.pm_exec_path];
          try { refs.push(require("node:fs").readlinkSync(`/proc/${pid}/cwd`)); } catch {}
          for (let ref of refs) {
            if (typeof ref !== "string" || !ref) continue;
            ref = ref.replace(/ \(deleted\)$/, "");
            const normalized = path.resolve(ref);
            if (normalized === target || normalized.startsWith(target + path.sep)) {
              process.exit(0);
            }
          }
        }
        process.exit(1);
      } catch {
        process.exit(2);
      }
    });
  ' "$target"
}

deploy_release_reference_status() {
  local release_path="$1" pm2_json="$2" reference_status
  if printf '%s' "$pm2_json" | deploy_pm2_json_references_release "$release_path"; then
    return 0
  else
    reference_status=$?
  fi
  [ "$reference_status" -eq 1 ] && return 1
  return 2
}

deploy_release_is_in_use() {
  local release_path="$1" pm2_json
  pm2_json="$(pm2 jlist 2>/dev/null)" || return 2
  deploy_release_reference_status "$release_path" "$pm2_json"
}

# Compare-and-swap rollback: never point current back if it no longer resolves
# to the release this operation owns. The verifier must check the restored SHA,
# process cwd, and local application health.
deploy_rollback_if_owned() {
  local expected_current="$1" rollback_target="$2" current_link="$3"
  local releases_dir="$4" expected_rollback_sha="$5" verifier="$6"
  local active_target expected_target rollback_sha

  deploy_is_release_child "$expected_current" "$releases_dir" || return 1
  deploy_is_release_child "$rollback_target" "$releases_dir" || return 1
  active_target="$(deploy_current_target "$current_link")"
  expected_target="$(deploy_normalize_path "$expected_current")"
  if [ "$active_target" != "$expected_target" ]; then
    echo "Rollback refused: current no longer points to the release owned by this deployment." >&2
    return 20
  fi

  [ -s "$rollback_target/.deployed-sha" ] || return 1
  rollback_sha="$(tr -d '[:space:]' < "$rollback_target/.deployed-sha")"
  [ "$rollback_sha" = "$expected_rollback_sha" ] || {
    echo "Rollback refused: rollback release SHA does not match the recorded SHA." >&2
    return 1
  }

  deploy_atomic_switch "$rollback_target" "$current_link" "$releases_dir" || return 1
  "$verifier" "$rollback_target" "$rollback_sha"
}

# BEGIN SHUN RELEASE FLOOR POLICY
# This file is a shared compatibility record, not a switch for enabling sales.
# Its installation/update must use the same exclusive .deploy.lock as every
# caller below; never remove it while the database can contain post-floor state.
deploy_shun_release_floor_allows() {
  local app_dir="$1" mode="$2" sha="${3:-}" root floor size entry
  local -a rows=() seen=()
  root="$app_dir/shared"
  floor="$root/.shun-rollback-floor-v1"
  [[ "$mode" == legacy || "$mode" == compatible ]] || return 1
  [[ -d "$root" && ! -L "$root" && -r "$root" && -x "$root" ]] || return 1
  if [[ ! -e "$floor" && ! -L "$floor" ]]; then return 0; fi
  # Alternate candidate overrides are never compatible recovery lanes.
  [[ "$mode" == compatible && "$sha" =~ ^[0-9a-f]{40}$ ]] || return 1
  [[ -f "$floor" && ! -L "$floor" && -r "$floor" ]] || return 1
  size="$(wc -c < "$floor")" || return 1
  [[ "$size" =~ ^[0-9]+$ && "$size" -le 4096 ]] || return 1
  mapfile -t rows < "$floor" || return 1
  [[ "${#rows[@]}" -ge 2 && "${#rows[@]}" -le 65 && "${rows[0]}" == ECFC_SHUN_ESCROW_FLOOR_V1 ]] || return 1
  [[ "$size" -eq $(( ${#rows[0]} + 1 + 41 * (${#rows[@]} - 1) )) ]] || return 1
  for entry in "${rows[@]:1}"; do
    [[ "$entry" =~ ^[0-9a-f]{40}$ ]] || return 1
    if [[ "${#seen[@]}" -gt 0 ]]; then
      local earlier
      for earlier in "${seen[@]}"; do [[ "$earlier" != "$entry" ]] || return 1; done
    fi
    seen+=("$entry")
  done
  for entry in "${seen[@]}"; do [[ "$entry" != "$sha" ]] || return 0; done
  return 1
}

# Only the regular deployment path may carry forward an already-installed
# Shun protocol. A legacy artifact or a non-descendant can never inherit it.
deploy_shun_normal_successor() {
  local mode="$1" repo="$2" previous_target="$3" previous_sha="$4" candidate_sha="$5"
  [[ "$mode" == full || "$mode" == skip-db ]] || return 1
  [[ "$previous_sha" != "$candidate_sha" ]] || return 1
  deploy_verify_dark_pack_servicing "$previous_target" "$previous_sha" &&
    deploy_require_dark_pack_commit_mode shun-pack-dark "$repo" "$candidate_sha" &&
    git -C "$repo" merge-base --is-ancestor "$previous_sha" "$candidate_sha"
}

# The same deployment lock covers the previous/current check, this atomic
# publication, and the subsequent release switch. Keep the current release
# in the pair so neither an overlapping request nor the immediate rollback
# loses the existing listing.
deploy_publish_shun_release_pair() (
  local app="$1" previous="$2" candidate="$3" previous_sha="$4" candidate_sha="$5"
  local floor="$app/shared/.shun-rollback-floor-v1" temporary
  [[ -f "$app/.deploy.lock" && ! -L "$app/.deploy.lock" &&
     "$app/.deploy.lock" -ef /proc/self/fd/9 ]] && flock -n 9 || return 1
  [[ "$previous" != "$candidate" && "$previous_sha" != "$candidate_sha" &&
     "${previous%/*}" == "$app/releases" && "${candidate%/*}" == "$app/releases" &&
     -L "$app/current" && "$(readlink -f -- "$app/current")" == "$previous" ]] || return 1
  deploy_shun_release_floor_allows "$app" compatible "$previous_sha" &&
    deploy_verify_dark_pack_servicing "$previous" "$previous_sha" &&
    deploy_verify_dark_pack_servicing "$candidate" "$candidate_sha" &&
    cmp -s -- "$previous/.deployed-sha" <(printf '%s\n' "$previous_sha") &&
    cmp -s -- "$candidate/.deployed-sha" <(printf '%s\n' "$candidate_sha") &&
    cmp -s -- "$candidate/.rollback-target" <(printf '%s\n%s\n' "$previous" "$previous_sha") || return 1
  temporary="$(mktemp "$app/shared/.shun-release-pair.XXXXXX")" || return 1
  trap 'rm -f -- "$temporary"' EXIT
  printf 'ECFC_SHUN_ESCROW_FLOOR_V1\n%s\n%s\n' "$previous_sha" "$candidate_sha" > "$temporary" &&
    chmod 0644 -- "$temporary" &&
    mv -Tf -- "$temporary" "$floor"
)

deploy_shun_legacy_gate_locked() {
  local app_dir="$1" protected="$2" observed
  [[ "$protected" =~ ^[0-9a-f]{40}$ ]] || return 1
  observed="$(timeout --kill-after=2s 25s git -C "$app_dir/repo" ls-remote --exit-code origin refs/heads/main 2>/dev/null)" || return 1
  [[ "$observed" == "$(printf '%s\trefs/heads/main' "$protected")" ]] || return 1
  deploy_shun_release_floor_allows "$app_dir" legacy
}
# END SHUN RELEASE FLOOR POLICY

# Read only the reviewed Web salary flag, never print other ecosystem values.
deploy_frame_salary_web_flag() {
  node -e '
    try {
      const c = require(require("node:path").resolve(process.argv[1], "ecosystem.config.js"));
      const apps = c.apps.filter(a => a.name === "easonfansclub");
      if (apps.length !== 1) throw Error();
      const f = apps[0].env?.FRAME_CREATOR_WEEKLY_SALARY_V2;
      if (f !== undefined && f !== "0" && f !== "1") throw Error();
      process.stdout.write(f ?? "0");
    } catch { process.exit(2); }
  ' "$1"
}

deploy_frame_salary_web_proc_matches() {
  node -e '
    try {
      const [pid, expected, allowance] = process.argv.slice(1);
      if (!/^[1-9][0-9]*$/.test(pid) || !/^[01]$/.test(expected)) throw Error();
      const prefix = "FRAME_CREATOR_WEEKLY_SALARY_V2=";
      const matching = require("node:fs").readFileSync("/proc/" + pid + "/environ", "utf8")
        .split("\0").filter(s => s.startsWith(prefix));
      if (expected === "0" && allowance === "allow-absent" && matching.length === 0) process.exit(0);
      if (matching.length !== 1 || matching[0] !== prefix + expected) throw Error();
    } catch { process.exit(1); }
  ' "$1" "$2" "${3:-}"
}

deploy_frame_salary_first_enable_allowed() {
  local previous_flag="$1" next_flag="$2" mode="$3" approval="$4" previous_sha="$5" required_live="$6"
  [[ "$previous_flag" =~ ^[01]$ && "$next_flag" =~ ^[01]$ ]] || return 1
  if [[ "$previous_flag" == 0 && "$next_flag" == 1 ]]; then
    [[ "$mode" == skip-db && "$approval" == 1 && "$previous_sha" =~ ^[a-f0-9]{40}$ &&
       "$previous_sha" == "$required_live" ]] || return 1
  else
    [[ -z "$approval" || "$approval" == 0 ]] || return 1
  fi
}

deploy_special_prescription_web_flag() {
  node -e '
    try {
      const apps = require(require("node:path").resolve(process.argv[1], "ecosystem.config.js")).apps;
      const web = apps.filter(a => a.name === "easonfansclub");
      if (web.length !== 1 || apps.some(a => a !== web[0] && a.env?.DAILY_PRESCRIPTION_SPECIAL_V2 !== undefined)) throw Error();
      const value = web[0].env?.DAILY_PRESCRIPTION_SPECIAL_V2;
      if (value !== undefined && value !== "0" && value !== "1") throw Error();
      process.stdout.write(value ?? "0");
    } catch { process.exit(2); }
  ' "$1"
}

deploy_special_prescription_web_proc_matches() {
  node -e '
    try {
      const [pid, expected] = process.argv.slice(1);
      if (!/^[1-9][0-9]*$/.test(pid) || !/^[01]$/.test(expected)) throw Error();
      const prefix = "DAILY_PRESCRIPTION_SPECIAL_V2=";
      const matching = require("node:fs").readFileSync("/proc/" + pid + "/environ", "utf8").split("\0").filter(s => s.startsWith(prefix));
      if (matching.length !== 1 || matching[0] !== prefix + expected) throw Error();
    } catch { process.exit(1); }
  ' "$1" "$2"
}

deploy_prescription_title_reader_present() {
  local marker="$1/scripts/special-prescription-title-reader.version"
  [[ -f "$marker" && ! -L "$marker" ]] && [[ "$(cat -- "$marker")" == LYRIC_TITLE_READER_V1 ]]
}

deploy_prescription_title_floor_allows() {
  local floor="$1/special-prescription-title-reader-floor"
  if [[ ! -e "$floor" && ! -L "$floor" ]]; then return 0; fi
  [[ -f "$floor" && ! -L "$floor" ]] &&
    [[ "$(cat -- "$floor")" == LYRIC_TITLE_READER_V1 ]] &&
    deploy_prescription_title_reader_present "$2"
}

deploy_prescription_title_floor_install() {
  local shared="$1" compatible_release="$2" floor tmp
  deploy_prescription_title_reader_present "$compatible_release" || return 1
  floor="$shared/special-prescription-title-reader-floor"
  if [[ -e "$floor" || -L "$floor" ]]; then
    deploy_prescription_title_floor_allows "$shared" "$compatible_release"
    return
  fi
  tmp="$(mktemp "$shared/.special-prescription-title-reader-floor.XXXXXX")" || return 1
  if ! { printf '%s\n' LYRIC_TITLE_READER_V1 > "$tmp" && mv -Tf -- "$tmp" "$floor"; }; then
    rm -f -- "$tmp"
    return 1
  fi
}

deploy_prescription_title_writes_flag() {
  node -e '
    try {
      const apps = require(require("node:path").resolve(process.argv[1], "ecosystem.config.js")).apps;
      const web = apps.filter(a => a.name === "easonfansclub");
      const key = "DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES";
      if (web.length !== 1 || apps.some(a => a !== web[0] && a.env?.[key] !== undefined)) throw Error();
      const value = web[0].env?.[key];
      if (value !== undefined && value !== "0" && value !== "1") throw Error();
      process.stdout.write(value ?? "0");
    } catch { process.exit(2); }
  ' "$1"
}

deploy_prescription_title_writes_first_enable_allowed() {
  local mode="$1" approval="$2" prior_sha="$3" expected_sha="$4" prior_target="$5" candidate_target="$6"
  [[ "$mode" == skip-db && "$approval" == 1 && "$prior_sha" =~ ^[a-f0-9]{40}$ && "$prior_sha" == "$expected_sha" ]] &&
    deploy_prescription_title_reader_present "$prior_target" &&
    deploy_prescription_title_reader_present "$candidate_target"
}

deploy_prescription_title_writes_proc_matches() {
  node -e '
    try {
      const [pid, expected] = process.argv.slice(1);
      if (!/^[1-9][0-9]*$/.test(pid) || !/^[01]$/.test(expected)) throw Error();
      const prefix = "DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES=";
      const env = require("node:fs").readFileSync("/proc/" + pid + "/environ", "utf8");
      const vars = env.split("\0").filter(item => item.startsWith(prefix));
      if (vars.length !== 1 || vars[0] !== prefix + expected) throw Error();
    } catch { process.exit(1); }
  ' "$1" "$2"
}

deploy_prescription_title_writes_dump_matches() {
  node -e '
    try {
      const [expected] = process.argv.slice(1);
      if (!/^[01]$/.test(expected)) throw Error();
      const path = require("node:path");
      const dump = path.join(process.env.PM2_HOME || path.join(require("node:os").homedir(), ".pm2"), "dump.pm2");
      const apps = JSON.parse(require("node:fs").readFileSync(dump, "utf8"));
      const web = apps.filter(a => (a.name ?? a.pm2_env?.name) === "easonfansclub");
      if (web.length !== 1) throw Error();
      const key = "DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES";
      const app = web[0];
      const values = [app.env?.[key], app[key], app.pm2_env?.env?.[key], app.pm2_env?.[key]].filter(v => v !== undefined);
      if (!values.length || values.some(v => v !== expected)) throw Error();
    } catch { process.exit(1); }
  ' "$1"
}

# Material reminder is Web-only. Old release artifacts with no key mean OFF.
# These checks emit only a reviewed flag or exit status, never arbitrary env.
deploy_web_feature_flag() {
  node -e '
    try {
      const [key, target, name] = process.argv.slice(1);
      if (!["MATERIAL_REDEMPTION_POPUP_ENABLED", "TOPIC_SUGGESTION_ENABLED"].includes(key)) throw Error();
      if (!["easonfansclub", "instagram-sync-worker"].includes(name)) throw Error();
      const apps = require(require("node:path").resolve(target, "ecosystem.config.js")).apps.filter(a => a.name === name);
      if (apps.length !== 1) throw Error();
      const configured = apps[0].env?.[key];
      const value = configured === undefined ? "0" : configured;
      if (!/^[01]$/.test(value) || typeof value !== "string" || (name !== "easonfansclub" && value !== "0")) throw Error();
      process.stdout.write(value);
    } catch { process.exit(2); }
  ' "$1" "$2" "$3"
}

deploy_web_feature_proc_matches() {
  node -e '
    try {
      const [key, pid, expected, absence] = process.argv.slice(1);
      if (!["MATERIAL_REDEMPTION_POPUP_ENABLED", "TOPIC_SUGGESTION_ENABLED"].includes(key)) throw Error();
      if (!/^[1-9][0-9]*$/.test(pid) || !/^[01]$/.test(expected)) throw Error();
      const prefix = key + "=";
      const values = require("node:fs").readFileSync("/proc/" + pid + "/environ", "utf8").split("\0").filter(v => v.startsWith(prefix));
      if (expected === "0" && absence === "allow-absent" && !values.length) process.exit(0);
      if (values.length !== 1 || values[0] !== prefix + expected) throw Error();
    } catch { process.exit(1); }
  ' "$1" "$2" "$3" "${4:-}"
}

deploy_web_feature_dump_matches() {
  node -e '
    try {
      const [key, name, expected, absence] = process.argv.slice(1);
      if (!["MATERIAL_REDEMPTION_POPUP_ENABLED", "TOPIC_SUGGESTION_ENABLED"].includes(key)) throw Error();
      if (!["easonfansclub", "instagram-sync-worker"].includes(name) || !/^[01]$/.test(expected)) throw Error();
      const path = require("node:path");
      const dump = path.join(process.env.PM2_HOME || path.join(require("node:os").homedir(), ".pm2"), "dump.pm2");
      const apps = JSON.parse(require("node:fs").readFileSync(dump, "utf8")).filter(a => (a.name ?? a.pm2_env?.name) === name);
      if (apps.length !== 1) throw Error();
      const app = apps[0];
      const values = [app.env?.[key], app[key], app.pm2_env?.env?.[key], app.pm2_env?.[key]].filter(v => v !== undefined);
      if (expected === "0" && absence === "allow-absent" && !values.length) process.exit(0);
      if (!values.length || values.some(v => v !== expected)) throw Error();
    } catch { process.exit(1); }
  ' "$1" "$2" "$3" "${4:-}"
}

deploy_web_feature_dark_live_matches() {
  local key="$1" pids pid
  pids="$(pm2 jlist | node -e '
    try {
      const apps = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      const pids = ["easonfansclub", "instagram-sync-worker"].map(name => {
        const matches = apps.filter(a => a.name === name);
        if (matches.length !== 1 || matches[0].pm2_env?.status !== "online") throw Error();
        const pid = Number(matches[0].pid);
        if (!Number.isSafeInteger(pid) || pid < 1) throw Error();
        return pid;
      });
      process.stdout.write(pids.join(" "));
    } catch { process.exit(1); }
  ')" || return 1
  for pid in $pids; do
    deploy_web_feature_proc_matches "$key" "$pid" 0 allow-absent || return 1
  done
  deploy_web_feature_dump_matches "$key" easonfansclub 0 allow-absent &&
    deploy_web_feature_dump_matches "$key" instagram-sync-worker 0 allow-absent
}

deploy_material_reminder_flag() { deploy_web_feature_flag MATERIAL_REDEMPTION_POPUP_ENABLED "$@"; }
deploy_material_reminder_proc_matches() { deploy_web_feature_proc_matches MATERIAL_REDEMPTION_POPUP_ENABLED "$@"; }
deploy_material_reminder_dump_matches() { deploy_web_feature_dump_matches MATERIAL_REDEMPTION_POPUP_ENABLED "$@"; }
deploy_material_reminder_dark_live_matches() { deploy_web_feature_dark_live_matches MATERIAL_REDEMPTION_POPUP_ENABLED "$@"; }
deploy_topic_suggestion_flag() { deploy_web_feature_flag TOPIC_SUGGESTION_ENABLED "$@"; }
deploy_topic_suggestion_proc_matches() { deploy_web_feature_proc_matches TOPIC_SUGGESTION_ENABLED "$@"; }
deploy_topic_suggestion_dump_matches() { deploy_web_feature_dump_matches TOPIC_SUGGESTION_ENABLED "$@"; }
deploy_topic_suggestion_dark_live_matches() { deploy_web_feature_dark_live_matches TOPIC_SUGGESTION_ENABLED "$@"; }

# Isolated packet runtime supervision; called only under the existing deploy lock.
packet_http_stop() {
  packet_http_managed=true
  packet_http_stopped=false
  sudo -n systemctl stop ecfc-packet-http.service || return 1
  [ "$(systemctl show ecfc-packet-http.service -p MainPID --value)" = 0 ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p ActiveState --value)" = inactive ] || return 1
  # systemctl stop can succeed even after SIGKILL or non-zero process exit.
  # Only CLD_EXITED (1), exit status 0 and successful unit result prove drain.
  [ "$(systemctl show ecfc-packet-http.service -p ExecMainCode --value)" = 1 ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p ExecMainStatus --value)" = 0 ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p Result --value)" = success ] || return 1
  packet_http_stopped=true
  echo "PACKET_HTTP_DRAINED=YES"
}


# Failed initial drain is NOT a successful drain. Only restore the unchanged
# old release if the exact observed controlled exit is fully stopped, with
# no listener/cgroup, before any migration or live switch. Never replay a claim.
packet_http_recover_failed_initial_stop() {
  local sha="$1" previous="$2" port="$3" listeners response
  [[ "$sha" =~ ^[0-9a-f]{40}$ && "$port" =~ ^[0-9]+$ && -n "$previous" ]] || return 1
  [ "${packet_http_managed}" = true ] && [ "${packet_http_stopped}" = false ] || return 1
  [ "$(readlink -f -- "$current_link")" = "$previous" ] || return 1
  [ "$(cat -- "$current_link/.deployed-sha")" = "$sha" ] || return 1
  systemctl is-enabled --quiet ecfc-packet-http.service || return 1
  [ "$(systemctl show ecfc-packet-http.service -p MainPID --value)" = 0 ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p ActiveState --value)" = failed ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p ControlGroup --value)" = "" ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p ExecMainCode --value)" = 1 ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p ExecMainStatus --value)" = 1 ] || return 1
  [ "$(systemctl show ecfc-packet-http.service -p Result --value)" = exit-code ] || return 1
  listeners="$(ss -H -ltn sport = :3012)" || return 1
  [ -z "$listeners" ] || return 1
  response="$(curl -fsS --max-time 10 "http://127.0.0.1:$port/api/health/live")" || return 1
  printf '%s' "$response" | node -e 'try{const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.ok===true&&d.service==="eason-fans-club"&&d.release===process.argv[1]?0:1)}catch{process.exit(1)}' "$sha" || return 1
  packet_http_start "$sha" || return 1
  echo "PACKET_HTTP_FAILED_INITIAL_DRAIN_OLD_RELEASE_RESTORED=$sha"
}

packet_http_start() {
  local sha="$1" attempt response pid
  [ "${packet_http_managed}" = true ] || return 0
  packet_http_stopped=false
  if ! sudo -n systemctl start ecfc-packet-http.service; then
    packet_http_stop || true
    return 1
  fi
  for attempt in $(seq 1 12); do
    response="$(curl -fsS --max-time 3 http://127.0.0.1:3012/healthz || true)"
    pid="$(systemctl show ecfc-packet-http.service -p MainPID --value)"
    if [[ "$pid" =~ ^[1-9][0-9]*$ ]] &&
      [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)" = "$(readlink -f "$current_link")" ] &&
      systemctl is-active --quiet ecfc-packet-http.service &&
      printf '%s' "$response" | node -e 'try {const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.ok===true&&d.service==="redemption-packet-http"&&d.release===process.argv[1]?0:1)}catch{process.exit(1)}' "$sha"; then
      packet_http_stopped=false
      echo "PACKET_HTTP_RELEASE_SHA_MATCH=$sha"
      return 0
    fi
    sleep 2
  done
  packet_http_stop || true
  return 1
}

# Post review staged recording/aggregation. The first two flags are shared by both real
# Post writers; the archive flag is never enabled in application processes.
# Never print arbitrary ecosystem configuration or process environment values.
deploy_post_review_flags() {
  node -e '
    try {
      const apps = require(require("node:path").resolve(process.argv[1], "ecosystem.config.js")).apps;
      const keys = ["POST_REVIEW_AGGREGATE_RECORD_EVENTS", "POST_REVIEW_AGGREGATE_ENABLED", "POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED"];
      const names = ["easonfansclub", "instagram-sync-worker"];
      if (!Array.isArray(apps) || apps.some(a => !names.includes(a.name) && keys.some(k => a.env?.[k] !== undefined))) throw Error();
      const tuples = names.map(name => {
        const matches = apps.filter(a => a.name === name);
        if (matches.length !== 1) throw Error();
        return keys.map(key => {
          const value = matches[0].env?.[key];
          if (value !== undefined && value !== "false" && value !== "true") throw Error();
          return value === "true" ? "1" : "0";
        }).join("");
      });
      if (tuples[0] !== tuples[1]) throw Error();
      process.stdout.write(tuples[0]);
    } catch { process.exit(2); }
  ' "$1"
}

deploy_post_review_record_transition_allowed() {
  local previous="$1" candidate="$2" mode="$3" approval="$4" previous_sha="$5" expected_sha="$6" aggregate_approval="${7:-0}"
  # Only the reviewed two-step forward sequence is allowed. Archive is not
  # part of this rollout; a fresh dark release cannot skip the recording phase.
  [[ "$previous" =~ ^(000|100|110)$ && "$candidate" =~ ^(000|100|110)$ && "$approval" =~ ^[01]$ && "$aggregate_approval" =~ ^[01]$ ]] || return 1
  case "$previous:$candidate" in
    000:100)
      [[ "$mode" == skip-db && "$approval" == 1 && "$aggregate_approval" == 0 && "$previous_sha" =~ ^[a-f0-9]{40}$ && "$previous_sha" == "$expected_sha" ]] || return 1 ;;
    100:110)
      [[ "$mode" == skip-db && "$approval" == 0 && "$aggregate_approval" == 1 && "$previous_sha" =~ ^[a-f0-9]{40}$ && "$previous_sha" == "$expected_sha" ]] || return 1 ;;
    000:000|100:100|110:110|100:000|110:100)
      [[ "$approval" == 0 && "$aggregate_approval" == 0 ]] || return 1 ;;
    *) return 1 ;;
  esac
}

deploy_post_review_dark_source_compatible() {
  local prior="$1" candidate="$2" path
  for path in lib/post-review-aggregate.ts prisma/migrations/20261227030000_post_review_queue_event/migration.sql; do
    [[ -f "$prior/$path" && ! -L "$prior/$path" && -f "$candidate/$path" && ! -L "$candidate/$path" ]] || return 1
    cmp -s -- "$prior/$path" "$candidate/$path" || return 1
  done
}

deploy_post_review_proc_matches() {
  node -e '
    try {
      const [pid, expected, absent] = process.argv.slice(1);
      if (!/^[1-9][0-9]*$/.test(pid) || !/^[01]{3}$/.test(expected)) throw Error();
      const keys = ["POST_REVIEW_AGGREGATE_RECORD_EVENTS", "POST_REVIEW_AGGREGATE_ENABLED", "POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED"];
      const environment = require("node:fs").readFileSync("/proc/" + pid + "/environ", "utf8").split("\0");
      for (const [index, key] of keys.entries()) {
        const values = environment.filter(v => v.startsWith(key + "="));
        if (absent === "allow-absent" && expected[index] === "0" && !values.length) continue;
        if (values.length !== 1 || values[0] !== key + "=" + (expected[index] === "1" ? "true" : "false")) throw Error();
      }
    } catch { process.exit(1); }
  ' "$1" "$2" "${3:-}"
}

deploy_post_review_live_flags_match() {
  local state="$1" absence="${2:-}" pids pid
  pids="$(pm2 jlist | node -e '
    try {
      const apps = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      const pids = ["easonfansclub", "instagram-sync-worker"].map(name => {
        const matches = apps.filter(a => a.name === name);
        if (matches.length !== 1 || matches[0].pm2_env?.status !== "online") throw Error();
        const pid = Number(matches[0].pid);
        if (!Number.isSafeInteger(pid) || pid < 1) throw Error();
        return pid;
      });
      process.stdout.write(pids.join(" "));
    } catch { process.exit(1); }
  ')" || return 1
  for pid in $pids; do
    deploy_post_review_proc_matches "$pid" "$state" "$absence" || return 1
  done
}

deploy_post_review_dump_matches() {
  node -e '
    try {
      const [name, expected] = process.argv.slice(1);
      if (!["easonfansclub", "instagram-sync-worker"].includes(name) || !/^[01]{3}$/.test(expected)) throw Error();
      const path = require("node:path");
      const dump = path.join(process.env.PM2_HOME || path.join(require("node:os").homedir(), ".pm2"), "dump.pm2");
      const apps = JSON.parse(require("node:fs").readFileSync(dump, "utf8")).filter(a => (a.name ?? a.pm2_env?.name) === name);
      if (apps.length !== 1) throw Error();
      const app = apps[0];
      const keys = ["POST_REVIEW_AGGREGATE_RECORD_EVENTS", "POST_REVIEW_AGGREGATE_ENABLED", "POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED"];
      for (const [index, key] of keys.entries()) {
        const values = [app.env?.[key], app[key], app.pm2_env?.env?.[key], app.pm2_env?.[key]].filter(v => v !== undefined);
        if (!values.length || values.some(v => v !== (expected[index] === "1" ? "true" : "false"))) throw Error();
      }
    } catch { process.exit(1); }
  ' "$1" "$2"
}
