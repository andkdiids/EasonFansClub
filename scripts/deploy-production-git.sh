#!/usr/bin/env bash
set -Eeuo pipefail

if ! declare -F deploy_atomic_switch >/dev/null 2>&1; then
  script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  source "${script_dir}/deploy-safety.sh"
fi

umask 027
export GIT_TERMINAL_PROMPT=0

if [ "$#" -lt 6 ] || [ "$#" -gt 7 ]; then
  echo "Usage: $0 APP_DIR APP_PORT DEPLOY_SHA PM2_APP_NAME GITHUB_REPOSITORY EXPECTED_PRODUCTION_SHA [--skip-db|--shun-column-only|--shun-pack-dark]" >&2
  exit 2
fi
if ! db_mode="$(deploy_parse_db_mode_arg "${@:7}")"; then
  echo "Usage: $0 APP_DIR APP_PORT DEPLOY_SHA PM2_APP_NAME GITHUB_REPOSITORY EXPECTED_PRODUCTION_SHA [--skip-db|--shun-column-only|--shun-pack-dark]" >&2
  exit 2
fi

APP_DIR="$1"
APP_PORT="$2"
DEPLOY_SHA="$3"
PM2_APP_NAME="$4"
GITHUB_REPOSITORY="$5"
EXPECTED_PRODUCTION_SHA="$6"

die() {
  echo "ERROR: $*" >&2
  exit 1
}

log_step() {
  printf '\n===== [deploy %s] %s =====\n' "$1" "$2"
}

fetch_exact_deploy_commit() {
  local attempt resolved_sha

  if git -C "${repo_dir}" cat-file -e "${DEPLOY_SHA}^{commit}" 2>/dev/null; then
    resolved_sha="$(git -C "${repo_dir}" rev-parse "${DEPLOY_SHA}^{commit}" 2>/dev/null || true)"
    if [ "${resolved_sha}" = "${DEPLOY_SHA}" ]; then
      echo "SERVER_GIT_CACHE_HIT=YES"
      return 0
    fi
  fi

  for attempt in 1 2 3; do
    echo "FETCH_ATTEMPT=${attempt}/3"
    if timeout --foreground --signal=TERM --kill-after=30s 10m \
      git -C "${repo_dir}" fetch --no-tags --prune origin "${DEPLOY_SHA}"; then
      resolved_sha="$(git -C "${repo_dir}" rev-parse "${DEPLOY_SHA}^{commit}" 2>/dev/null || true)"
      if [ "${resolved_sha}" = "${DEPLOY_SHA}" ]; then
        echo "SERVER_GIT_FETCH=OK"
        return 0
      fi
      echo "Exact SHA fetch attempt ${attempt}/3 did not resolve to DEPLOY_SHA." >&2
    else
      echo "Exact SHA fetch attempt ${attempt}/3 failed." >&2
    fi

    if [ "${attempt}" -eq 1 ]; then
      sleep 5
    elif [ "${attempt}" -eq 2 ]; then
      sleep 15
    fi
  done

  echo "SERVER_GIT_ACCESS=NOT_READY: unable to fetch exact ${DEPLOY_SHA} from origin after 3 attempts." >&2
  return 1
}

if [ "${APP_DIR}" != "/home/apps/easonfansclub" ]; then
  die "Refusing an unexpected production application directory: ${APP_DIR}"
fi
if [[ "${APP_PORT}" =~ ^[0-9]+$ ]]; then :; else
  die "APP_PORT must be numeric."
fi
if [[ "${DEPLOY_SHA}" =~ ^[0-9a-f]{40}$ ]]; then :; else
  die "DEPLOY_SHA is not a 40-character hexadecimal Git SHA."
fi
if [[ "${EXPECTED_PRODUCTION_SHA}" =~ ^[0-9a-f]{40}$ ]]; then :; else
  die "EXPECTED_PRODUCTION_SHA is not a full lowercase Git SHA."
fi
if [[ "${PM2_APP_NAME}" =~ ^[A-Za-z0-9._-]+$ ]]; then :; else
  die "PM2_APP_NAME contains unexpected characters."
fi
if [ "${PM2_APP_NAME}" != "easonfansclub" ]; then
  die "Refusing to target a PM2 process other than easonfansclub."
fi
if [[ "${GITHUB_REPOSITORY}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then :; else
  die "GITHUB_REPOSITORY has an unexpected format."
fi

releases_dir="${APP_DIR}/releases"
shared_dir="${APP_DIR}/shared"
repo_dir="${APP_DIR}/repo"
current_link="${APP_DIR}/current"
release_id=""
release_dir=""
previous_target=""
previous_sha=""
rollback_target=""
deployment_succeeded=false
deploy_lock_acquired=false
database_migration_started=false
database_migration_completed=false
release_switched=false
safe_previous_release_verified=false
db_maintenance_hold_file="${shared_dir}/deploy-db-maintenance.hold"
db_maintenance_hold_owned=false
instagram_maintenance_hold_pid=""
instagram_maintenance_hold_log=""
instagram_maintenance_hold_started=false
instagram_maintenance_hold_released=false
instagram_maintenance_hold_release_uncertain=false
instagram_maintenance_hold_ready=false
instagram_maintenance_hold_persisted=false
legacy_instagram_worker_stopped=false
legacy_instagram_worker_was_running=false
legacy_web_stopped=false
legacy_web_was_running=false
PNPM_CMD=()
packet_http_managed=false
packet_http_stopped=false
packet_http_initial_drain_in_progress=false


prune_worktrees() {
  [ "${deploy_lock_acquired}" = true ] || return 0
  [ "${db_mode}" != shun-column-only ] || return 0
  if [ -d "${repo_dir}" ] &&
     [ "$(git -C "${repo_dir}" rev-parse --is-inside-work-tree 2>/dev/null || true)" = true ]; then
    git -C "${repo_dir}" worktree prune --expire now >/dev/null 2>&1 || true
  fi
}

assert_release_valid() {
  local candidate="$1" marker
  case "${candidate}" in
    "${releases_dir}/"*) ;;
    *) return 1 ;;
  esac
  [ -d "${candidate}" ] || return 1
  [ -s "${candidate}/.deployed-sha" ] || return 1
  [ -f "${candidate}/ecosystem.config.js" ] || return 1
  [ -r "${candidate}/.env" ] || return 1
  [ -s "${candidate}/.env" ] || return 1
  marker="$(tr -d '[:space:]' < "${candidate}/.deployed-sha" 2>/dev/null || true)"
  [[ "${marker}" =~ ^[0-9a-f]{40}$ ]]
}

remove_release() {
  local release_path="$1" release_name active_target resolved_path in_use_status
  case "${release_path}" in
    "${releases_dir}/"*) ;;
    *)
      echo "Refusing to remove a path outside releases/: ${release_path}" >&2
      return 1
      ;;
  esac
  release_name="${release_path#${releases_dir}/}"
  case "${release_name}" in
    ""|*/*|.|..)
      echo "Refusing to remove a non-release child path: ${release_path}" >&2
      return 1
      ;;
  esac
  active_target="$(readlink -f -- "${current_link}" 2>/dev/null || true)"
  resolved_path="$(readlink -f -- "${release_path}" 2>/dev/null || true)"
  if [ "${release_path}" = "${active_target}" ] ||
     [ "${resolved_path}" = "${active_target}" ] ||
     [ "${release_path}" = "${previous_target:-}" ] ||
     [ "${resolved_path}" = "${previous_target:-}" ] ||
     [ "${release_path}" = "${rollback_target:-}" ] ||
     [ "${resolved_path}" = "${rollback_target:-}" ]; then
    echo "Refusing to remove the active release: ${release_path}" >&2
    return 1
  fi
  if release_is_referenced_by_pm2 "${release_path}"; then
    echo "Refusing to remove a release referenced by a live PM2 process: ${release_path}" >&2
    return 1
  else
    in_use_status=$?
  fi
  if [ "${in_use_status}" -ne 1 ]; then
    echo "Unable to verify PM2 release references; preserving ${release_path}." >&2
    return 1
  fi
  if [ -d "${repo_dir}" ] &&
     [ "$(git -C "${repo_dir}" rev-parse --is-inside-work-tree 2>/dev/null || true)" = true ]; then
    git -C "${repo_dir}" worktree remove --force "${release_path}" >/dev/null 2>&1 || true
  fi
  if [ -d "${release_path}" ] || [ -L "${release_path}" ]; then
    rm -rf -- "${release_path}"
  fi
  prune_worktrees
}

cleanup_failed_release() {
  if [ -n "${release_dir}" ] &&
     { [ -d "${release_dir}" ] || [ -L "${release_dir}" ]; }; then
    remove_release "${release_dir}" || true
  fi
  prune_worktrees
}

release_is_referenced_by_pm2() {
  deploy_release_is_in_use "$1"
}

recover_abandoned_releases() {
  local active_target release_path release_name
  active_target="$(readlink -f -- "${current_link}" 2>/dev/null || true)"
  while IFS= read -r release_path; do
    [ -d "${release_path}" ] || continue
    [ "${release_path}" = "${active_target}" ] && continue
    [ "${release_path}" = "${previous_target}" ] && continue
    [ "${release_path}" = "${rollback_target}" ] && continue
    release_name="${release_path#${releases_dir}/}"

    if [ -f "${release_path}/.deploy-failed" ] ||
       [ -f "${release_path}/.deploy-in-progress" ] ||
       { [ ! -s "${release_path}/.deployed-sha" ] &&
         [[ "${release_name}" =~ ^[0-9]{14}-[0-9a-f]{12}(-[0-9]+)?$ ]]; }; then
      echo "Removing abandoned release worktree: ${release_path}"
      remove_release "${release_path}" || die "Unable to remove abandoned release: ${release_path}"
    fi
  done < <(find "${releases_dir}" -mindepth 1 -maxdepth 1 -type d -print)
  prune_worktrees
}

read_instagram_worker_process_state() {
  local process_json snapshot
  process_json="$(pm2 jlist 2>/dev/null)" || return 1
  snapshot="$(printf '%s' "${process_json}" | node -e '
    let raw = "";
    process.stdin.on("data", chunk => raw += chunk);
    process.stdin.on("end", () => {
      try {
        const apps = JSON.parse(raw).filter(entry => entry.name === "instagram-sync-worker");
        if (!apps.length) return process.stdout.write("ABSENT\t");
        const stopped = apps.every(entry => (entry.pm2_env || {}).status === "stopped");
        const pids = apps.map(entry => Number(entry.pid || (entry.pm2_env || {}).pid || 0))
          .filter(pid => Number.isSafeInteger(pid) && pid > 0);
        process.stdout.write((stopped ? "stopped" : "active") + "\t" + pids.join(" "));
      } catch { process.exitCode = 2; }
    });
  ')" || return 1
  IFS=$'\t' read -r legacy_worker_pm2_status legacy_worker_pm2_pids <<<"${snapshot}"
  [ -n "${legacy_worker_pm2_status}" ]
}

legacy_instagram_worker_process_alive() {
  local worker_pid
  for worker_pid in ${legacy_worker_pm2_pids}; do
    [[ "${worker_pid}" =~ ^[1-9][0-9]*$ ]] || return 2
    if kill -0 "${worker_pid}" 2>/dev/null; then return 0; fi
  done
  return 1
}

read_named_pm2_process_state() {
  local app_name="$1" process_json snapshot
  process_json="$(pm2 jlist 2>/dev/null)" || return 1
  snapshot="$(printf '%s' "${process_json}" | node -e '
    let raw = "";
    process.stdin.on("data", chunk => raw += chunk);
    process.stdin.on("end", () => {
      try {
        const apps = JSON.parse(raw).filter(entry => entry.name === process.argv[1]);
        if (!apps.length) return process.stdout.write("ABSENT\t");
        const stopped = apps.every(entry => (entry.pm2_env || {}).status === "stopped");
        const pids = apps.map(entry => Number(entry.pid || (entry.pm2_env || {}).pid || 0))
          .filter(pid => Number.isSafeInteger(pid) && pid > 0);
        process.stdout.write((stopped ? "stopped" : "active") + "\t" + pids.join(" "));
      } catch { process.exitCode = 2; }
    });
  ' "${app_name}")" || return 1
  IFS=$'\t' read -r named_pm2_status named_pm2_pids <<<"${snapshot}"
  [ -n "${named_pm2_status}" ]
}

named_pm2_process_alive() {
  local process_pid
  for process_pid in ${named_pm2_pids:-}; do
    [[ "${process_pid}" =~ ^[1-9][0-9]*$ ]] || return 2
    if kill -0 "${process_pid}" 2>/dev/null; then return 0; fi
  done
  return 1
}

stop_legacy_web_app() {
  local attempt process_alive
  read_named_pm2_process_state "${PM2_APP_NAME}" || die "Unable to inspect the current Web process before database migration."
  if [ "${named_pm2_status}" = ABSENT ]; then
    echo "LEGACY_WEB_APP=ABSENT"
    return 0
  fi
  if [ "${named_pm2_status}" = stopped ] && ! named_pm2_process_alive; then
    echo "LEGACY_WEB_APP=ALREADY_STOPPED"
    return 0
  fi

  legacy_web_was_running=true
  echo "Stopping the legacy Web app so its unfenced Instagram admin routes cannot write during migration."
  timeout --foreground --signal=TERM --kill-after=30s 2m pm2 stop "${PM2_APP_NAME}" \
    || die "Unable to stop the legacy Web app safely before migration."
  for attempt in $(seq 1 120); do
    read_named_pm2_process_state "${PM2_APP_NAME}" || die "Unable to confirm legacy Web shutdown."
    process_alive=false
    if named_pm2_process_alive; then process_alive=true; fi
    if [ "${named_pm2_status}" = stopped ] && [ "${process_alive}" = false ]; then
      legacy_web_stopped=true
      echo "LEGACY_WEB_APP_STOPPED=YES"
      return 0
    fi
    sleep 1
  done
  die "Legacy Web app did not exit after PM2 stop; database migration is blocked."
}

stop_legacy_instagram_worker() {
  local attempt process_alive
  read_instagram_worker_process_state || die "Unable to inspect the legacy Instagram Worker before migration."
  if [ "${legacy_worker_pm2_status}" = ABSENT ]; then
    echo "LEGACY_INSTAGRAM_WORKER=ABSENT"
    return 0
  fi
  if [ "${legacy_worker_pm2_status}" = stopped ] && ! legacy_instagram_worker_process_alive; then
    echo "LEGACY_INSTAGRAM_WORKER=ALREADY_STOPPED"
    return 0
  fi

  legacy_instagram_worker_was_running=true
  echo "Stopping the pre-fencing Instagram Worker and waiting for its process to exit."
  timeout --foreground --signal=TERM --kill-after=30s 8m pm2 stop instagram-sync-worker \
    || die "Unable to stop the legacy Instagram Worker safely before migration."
  for attempt in $(seq 1 480); do
    read_instagram_worker_process_state || die "Unable to confirm legacy Worker shutdown."
    process_alive=false
    if legacy_instagram_worker_process_alive; then process_alive=true; fi
    if [ "${legacy_worker_pm2_status}" = stopped ] && [ "${process_alive}" = false ]; then
      legacy_instagram_worker_stopped=true
      echo "LEGACY_INSTAGRAM_WORKER_STOPPED=YES"
      return 0
    fi
    sleep 1
  done
  die "Legacy Instagram Worker did not exit after PM2 stop; database migration is blocked."
}

start_instagram_maintenance_drain() {
  local attempt
  instagram_maintenance_hold_log="$(mktemp "${shared_dir}/.instagram-maintenance-${DEPLOY_SHA}.XXXXXX")" \
    || die "Unable to create a private log for the Instagram maintenance helper."
  chmod 600 -- "${instagram_maintenance_hold_log}" || die "Unable to protect the Instagram maintenance helper log."
  (
    cd "${release_dir}"
    umask 077
    # Keep the tracked PID identical to the process handling release signals.
    exec node --import tsx scripts/instagram-maintenance-hold.ts 1800000 --allow-legacy-lease-schema
  ) >"${instagram_maintenance_hold_log}" 2>&1 &
  instagram_maintenance_hold_pid=$!
  instagram_maintenance_hold_started=true
  instagram_maintenance_hold_released=false
  instagram_maintenance_hold_ready=false
  instagram_maintenance_hold_persisted=false
  instagram_maintenance_hold_release_uncertain=false
  for attempt in $(seq 1 480); do
    if grep -Fxq 'INSTAGRAM_MAINTENANCE_DRAIN_READY=YES' "${instagram_maintenance_hold_log}" 2>/dev/null; then
      instagram_maintenance_hold_ready=true
      instagram_maintenance_hold_persisted=true
      echo "INSTAGRAM_MAINTENANCE_DRAIN_READY=YES"
      return 0
    fi
    if ! kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null; then
      print_instagram_maintenance_helper_log
      return 1
    fi
    sleep 1
  done
  echo "Instagram Worker admission did not drain within eight minutes." >&2
  print_instagram_maintenance_helper_log
  return 1
}

print_instagram_maintenance_helper_log() {
  if [ -z "${instagram_maintenance_hold_log}" ] || [ ! -r "${instagram_maintenance_hold_log}" ]; then
    echo "INSTAGRAM_MAINTENANCE_HELPER_LOG=UNAVAILABLE" >&2
    return 0
  fi
  echo "INSTAGRAM_MAINTENANCE_HELPER_LOG_BEGIN" >&2
  sed -E 's#(mysql|postgresql|postgres)://[^[:space:]]+#\1://[REDACTED]#gi' \
    "${instagram_maintenance_hold_log}" >&2 || true
  echo "INSTAGRAM_MAINTENANCE_HELPER_LOG_END" >&2
}

print_instagram_maintenance_helper_diagnostics() {
  local helper_status
  if [ -z "${instagram_maintenance_hold_pid}" ]; then
    echo "INSTAGRAM_MAINTENANCE_HELPER_PID_STATE=UNTRACKED" >&2
  elif kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null; then
    echo "INSTAGRAM_MAINTENANCE_HELPER_PID_STATE=ALIVE" >&2
  else
    echo "INSTAGRAM_MAINTENANCE_HELPER_PID_STATE=EXITED" >&2
    if wait "${instagram_maintenance_hold_pid}"; then helper_status=0; else helper_status=$?; fi
    echo "INSTAGRAM_MAINTENANCE_HELPER_EXIT_STATUS=${helper_status}" >&2
    instagram_maintenance_hold_pid=""
  fi
  echo "INSTAGRAM_MAINTENANCE_HELPER_READY_FLAG=${instagram_maintenance_hold_ready}" >&2
  if [ -n "${instagram_maintenance_hold_log}" ] &&
     grep -Fxq 'INSTAGRAM_MAINTENANCE_DRAIN_READY=YES' "${instagram_maintenance_hold_log}" 2>/dev/null; then
    echo "INSTAGRAM_MAINTENANCE_HELPER_READY_MARKER=YES" >&2
  else
    echo "INSTAGRAM_MAINTENANCE_HELPER_READY_MARKER=NO" >&2
  fi
  print_instagram_maintenance_helper_log
}

assert_instagram_maintenance_drain_live() {
  if [ -z "${instagram_maintenance_hold_pid}" ] ||
     ! kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null ||
     [ "${instagram_maintenance_hold_ready}" != true ] ||
     ! grep -Fxq 'INSTAGRAM_MAINTENANCE_DRAIN_READY=YES' "${instagram_maintenance_hold_log}" 2>/dev/null; then
    print_instagram_maintenance_helper_diagnostics
    die "Instagram maintenance helper is no longer live; refusing to continue with migration or release switching."
  fi
}

abandon_instagram_maintenance_drain() {
  local attempt
  [ -n "${instagram_maintenance_hold_pid}" ] || return 0
  if kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null; then
    kill -TERM "${instagram_maintenance_hold_pid}" 2>/dev/null || true
    for attempt in $(seq 1 10); do
      kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null || break
      sleep 1
    done
    if kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null; then
      kill -KILL "${instagram_maintenance_hold_pid}" 2>/dev/null || true
    fi
  fi
  wait "${instagram_maintenance_hold_pid}" 2>/dev/null || true
  instagram_maintenance_hold_pid=""
  echo "INSTAGRAM_MAINTENANCE_HELPER_STOPPED_WITHOUT_RELEASE=YES"
}

release_instagram_maintenance_drain() {
  local helper_status
  [ -n "${instagram_maintenance_hold_pid}" ] || return 1
  if ! kill -0 "${instagram_maintenance_hold_pid}" 2>/dev/null; then
    grep -Fxq 'INSTAGRAM_MAINTENANCE_HOLD_RELEASED=YES' "${instagram_maintenance_hold_log}" 2>/dev/null
    helper_status=$?
    instagram_maintenance_hold_pid=""
    if [ "${helper_status}" -eq 0 ]; then
      rm -f -- "${instagram_maintenance_hold_log}"
      instagram_maintenance_hold_log=""
      instagram_maintenance_hold_released=true
      instagram_maintenance_hold_persisted=false
      instagram_maintenance_hold_release_uncertain=false
      return 0
    fi
    instagram_maintenance_hold_release_uncertain=true
    instagram_maintenance_hold_persisted=false
    return 1
  fi
  instagram_maintenance_hold_release_uncertain=true
  instagram_maintenance_hold_persisted=false
  kill -USR2 "${instagram_maintenance_hold_pid}" 2>/dev/null || return 1
  if wait "${instagram_maintenance_hold_pid}"; then helper_status=0; else helper_status=$?; fi
  instagram_maintenance_hold_pid=""
  if [ "${helper_status}" -eq 0 ] && grep -Fxq 'INSTAGRAM_MAINTENANCE_HOLD_RELEASED=YES' "${instagram_maintenance_hold_log}"; then
    rm -f -- "${instagram_maintenance_hold_log}"
    instagram_maintenance_hold_log=""
    instagram_maintenance_hold_released=true
    instagram_maintenance_hold_persisted=false
    instagram_maintenance_hold_release_uncertain=false
    echo "INSTAGRAM_MAINTENANCE_HOLD_RELEASED=YES"
    return 0
  fi
  print_instagram_maintenance_helper_log
  instagram_maintenance_hold_release_uncertain=true
  return 1
}

reestablish_instagram_maintenance_hold() {
  if [ "${instagram_maintenance_hold_started}" != true ] || [ -n "${instagram_maintenance_hold_pid}" ]; then
    return 1
  fi
  [ -d "${release_dir}" ] || {
    echo "Cannot re-establish the persistent Instagram maintenance hold without the candidate helper." >&2
    return 1
  }
  start_instagram_maintenance_drain || return 1
  abandon_instagram_maintenance_drain
  instagram_maintenance_hold_released=false
  echo "INSTAGRAM_MAINTENANCE_HOLD_RETAINED=YES"
}

on_exit() {
  local status=$?
  local active_target expected_target previous_normalized preserve_release=false
  trap - EXIT HUP INT TERM
  trap '' HUP INT TERM

  if [ "${deployment_succeeded}" != true ] && [ -n "${release_dir}" ]; then
    active_target="$(deploy_current_target "${current_link}")"
    expected_target="$(deploy_normalize_path "${release_dir}")"
    if [ -n "$expected_target" ] && [ "$active_target" = "$expected_target" ]; then
      if declare -F rollback_release >/dev/null 2>&1 && rollback_release; then
        echo "Interrupted deployment rolled back to ${previous_target}." >&2
      else
        echo "Automatic rollback did not complete; preserving candidate release ${release_dir} for recovery." >&2
        preserve_release=true
      fi
    fi
    active_target="$(deploy_current_target "${current_link}")"
    previous_normalized="$(deploy_normalize_path "${previous_target}")"
    if [ -n "${previous_normalized}" ] && [ "${active_target}" = "${previous_normalized}" ] &&
       { [ "${database_migration_started}" != true ] ||
         { [ "${database_migration_completed}" = true ] && [ "${release_switched}" != true ]; } ||
         [ "${safe_previous_release_verified}" = true ]; }; then
      safe_previous_release_verified=true
    else
      safe_previous_release_verified=false
    fi
  fi

  if [ "${db_mode}" = skip-db ] && [ "${db_maintenance_hold_owned}" = true ]; then
    active_target="$(deploy_current_target "${current_link}")"
    expected_target="$(deploy_normalize_path "${release_dir}")"
    previous_normalized="$(deploy_normalize_path "${previous_target}")"
    if [ "${deployment_succeeded}" = true ] || [ "${active_target}" = "${previous_normalized}" ]; then
      if deploy_remove_db_maintenance_hold "${db_maintenance_hold_file}" "${DEPLOY_SHA}"; then
        echo "Database-maintenance hold removed after the candidate was verified or safely rolled back."
      else
        echo "Unable to remove the owned database-maintenance hold; operator review is required." >&2
      fi
    else
      echo "Candidate remains active after failed rollback; retaining the database-maintenance hold." >&2
    fi
  fi

  if [ -n "${instagram_maintenance_hold_pid}" ]; then
    active_target="$(deploy_current_target "${current_link}")"
    previous_normalized="$(deploy_normalize_path "${previous_target}")"
    if [ "${instagram_maintenance_hold_ready}" = true ] &&
       { [ "${deployment_succeeded}" = true ] || [ "${safe_previous_release_verified}" = true ]; }; then
      if release_instagram_maintenance_drain; then
        :
      else
        echo "Maintenance outcome is uncertain; preserving the database hold and leaving the legacy Worker stopped." >&2
        abandon_instagram_maintenance_drain
      fi
    else
      echo "Rollback or drain could not be verified; preserving the database hold and leaving the legacy Worker stopped." >&2
      abandon_instagram_maintenance_drain
    fi
  fi

  active_target="$(deploy_current_target "${current_link}")"
  previous_normalized="$(deploy_normalize_path "${previous_target}")"
  if [ "${deployment_succeeded}" != true ] &&
     [ "${instagram_maintenance_hold_started}" = true ] &&
     [ -z "${instagram_maintenance_hold_pid}" ] &&
     { [ "${instagram_maintenance_hold_release_uncertain}" = true ] ||
       { [ "${instagram_maintenance_hold_released}" = true ] && [ "${safe_previous_release_verified}" != true ]; }; } &&
     [ "${instagram_maintenance_hold_persisted}" != true ]; then
    echo "The maintenance connection ended before a safe rollback was proven; re-establishing a persistent Worker hold." >&2
    if reestablish_instagram_maintenance_hold; then
      legacy_instagram_worker_stopped=true
    else
      abandon_instagram_maintenance_drain
      echo "Unable to prove a persistent maintenance hold; the local Worker remains stopped and operator recovery is required." >&2
    fi
  fi

  if [ "${deployment_succeeded}" != true ] &&
     [ "${legacy_web_stopped}" = true ] &&
     [ "${legacy_web_was_running}" = true ] &&
     [ -n "${previous_normalized}" ] && [ "${active_target}" = "${previous_normalized}" ] &&
     [ "${safe_previous_release_verified}" = true ]; then
    legacy_sha="$(tr -d '[:space:]' < "${previous_target}/.deployed-sha" 2>/dev/null || true)"
    if [[ "${legacy_sha}" =~ ^[0-9a-f]{40}$ ]] &&
       reload_pm2 "${PM2_APP_NAME}" "${legacy_sha}" &&
       check_web_health "${previous_target}" "${legacy_sha}"; then
      legacy_web_stopped=false
      echo "LEGACY_WEB_APP_RESTORED=YES"
    else
      echo "Unable to restart the previous Web app after a verified safe abort." >&2
    fi
  fi

  if [ "${deployment_succeeded}" != true ] &&
     [ "${legacy_instagram_worker_stopped}" = true ] &&
     [ "${legacy_instagram_worker_was_running}" = true ] &&
     [ -n "${previous_normalized}" ] && [ "${active_target}" = "${previous_normalized}" ] &&
     [ "${safe_previous_release_verified}" = true ] &&
     { [ "${instagram_maintenance_hold_started}" != true ] || [ "${instagram_maintenance_hold_released}" = true ]; }; then
    legacy_sha="$(tr -d '[:space:]' < "${previous_target}/.deployed-sha" 2>/dev/null || true)"
    if [[ "${legacy_sha}" =~ ^[0-9a-f]{40}$ ]] &&
       reload_pm2 instagram-sync-worker "${legacy_sha}" &&
       check_health "${previous_target}" "${legacy_sha}"; then
      legacy_instagram_worker_stopped=false
      echo "LEGACY_INSTAGRAM_WORKER_RESTORED=YES"
    else
      echo "Unable to restart the previous Instagram Worker after a verified rollback." >&2
    fi
  fi

  if [ "${deployment_succeeded}" != true ] && [ "${packet_http_managed}" = true ] &&
     [ "${packet_http_stopped}" = true ] && [ "${safe_previous_release_verified}" = true ] &&
     [ "$active_target" = "$previous_normalized" ] && [ ! -e "$db_maintenance_hold_file" ]; then
    packet_http_start "$previous_sha" || echo "PACKET_HTTP_ROLLBACK_REQUIRES_RECOVERY=YES" >&2
  elif [ "${deployment_succeeded}" != true ] && [ "${packet_http_initial_drain_in_progress}" = true ] &&
       [ "${database_migration_started}" != true ] && [ "${release_switched}" != true ] &&
       [ "${safe_previous_release_verified}" = true ] && [ "$active_target" = "$previous_normalized" ] &&
       [ ! -e "$db_maintenance_hold_file" ]; then
    # Keep the deployment aborted even if the unchanged old service can be recovered.
    packet_http_recover_failed_initial_stop "$previous_sha" "$previous_normalized" "$APP_PORT" ||
      echo "PACKET_HTTP_FAILED_DRAIN_REQUIRES_OPERATOR_RECOVERY=YES" >&2
  fi

  if [ -d "${release_dir}" ] && [ "${deployment_succeeded}" != true ]; then
    printf '%s\n' "${DEPLOY_SHA}" > "${release_dir}/.deploy-failed" || true
  fi
  if [ "${preserve_release}" != true ]; then
    cleanup_failed_release || true
  fi
  return "${status}"
}

handle_signal() {
  local signal_name="$1" exit_status="$2"
  echo "Received ${signal_name}; attempting safe rollback before exit." >&2
  exit "$exit_status"
}
trap on_exit EXIT
trap 'handle_signal HUP 129' HUP
trap 'handle_signal INT 130' INT
trap 'handle_signal TERM 143' TERM

log_step "1/8" "Load runtime and validate the stable release layout"
export NVM_DIR="${HOME}/.nvm"
if [ -s "${NVM_DIR}/nvm.sh" ]; then
  . "${NVM_DIR}/nvm.sh"
fi

command -v git >/dev/null 2>&1 || die "git is not installed on the deployment host."
command -v node >/dev/null 2>&1 || die "node is not installed on the deployment host."
command -v pm2 >/dev/null 2>&1 || die "pm2 is not installed on the deployment host."
command -v curl >/dev/null 2>&1 || die "curl is not installed on the deployment host."
command -v readlink >/dev/null 2>&1 || die "readlink is not installed on the deployment host."
command -v flock >/dev/null 2>&1 || die "flock is not installed on the deployment host."
command -v timeout >/dev/null 2>&1 || die "timeout is not installed on the deployment host."

test -d "${APP_DIR}" || die "Application directory does not exist: ${APP_DIR}"
test -w "${APP_DIR}" || die "Application directory is not writable: ${APP_DIR}"
test -f "${APP_DIR}/.deploy.lock" || die "Deployment lock file is missing; refusing to create production state implicitly."
exec 9<>"${APP_DIR}/.deploy.lock"
flock -n 9 || die "Another production deployment is already in progress."

# The read and every later mutation share descriptor 9's exclusive flock.
# Do not fetch, prune, create a release, migrate, or reload before this gate.
test -L "${current_link}" || die "Production current must be a symlink into releases/."
previous_target="$(deploy_require_expected_production_sha "${current_link}" "${releases_dir}" "${EXPECTED_PRODUCTION_SHA}")" \
  || die "Locked production SHA guard rejected this deployment."
deploy_shun_release_floor_allows "${APP_DIR}" compatible "${EXPECTED_PRODUCTION_SHA}" \
  || die "Current production release is refused by the Shun rollback floor."
deploy_lock_acquired=true
echo "LOCKED_PRODUCTION_SHA=${EXPECTED_PRODUCTION_SHA}"

test -d "${releases_dir}" || die "Release directory does not exist: ${releases_dir}"
test -w "${releases_dir}" || die "Release directory is not writable: ${releases_dir}"
test -d "${shared_dir}" || die "Shared directory does not exist: ${shared_dir}"
test -w "${shared_dir}" || die "Shared directory is not writable: ${shared_dir}"
test -r "${shared_dir}/.env" || die "Production shared/.env is not readable."
test -s "${shared_dir}/.env" || die "Production shared/.env is empty."
shared_env_real="$(readlink -f -- "${shared_dir}/.env" 2>/dev/null || true)"
test -n "${shared_env_real}" || die "Production shared/.env does not resolve to a file."
test -f "${shared_env_real}" || die "Production shared/.env target is not a regular file."
test -L "${current_link}" || die "Production current must be a symlink into releases/."

case "${previous_target}" in
  "${releases_dir}/"*) ;;
  *) die "Current target is outside the release root: ${previous_target}" ;;
esac
assert_release_valid "${previous_target}" || die "Current release is not a valid rollback target: ${previous_target}"
previous_sha="$(tr -d '[:space:]' < "${previous_target}/.deployed-sha")"
if [ -s "${shared_dir}/previous-release" ]; then
  rollback_target="$(tr -d '[:space:]' < "${shared_dir}/previous-release")"
  case "${rollback_target}" in
    "${releases_dir}/"*) ;;
    *) die "Recorded previous release is outside the release root: ${rollback_target}" ;;
  esac
  assert_release_valid "${rollback_target}" || die "Recorded previous release is not available: ${rollback_target}"
fi

if [ ! -d "${repo_dir}" ]; then
  die "SERVER_GIT_ACCESS=NOT_READY: cached repository is missing at ${repo_dir}."
fi
if [ "$(git -C "${repo_dir}" rev-parse --is-inside-work-tree 2>/dev/null || true)" != true ]; then
  die "SERVER_GIT_ACCESS=NOT_READY: ${repo_dir} is not a usable non-bare Git checkout."
fi
origin_url="$(git -C "${repo_dir}" remote get-url origin 2>/dev/null || true)"
[ -n "${origin_url}" ] || die "SERVER_GIT_ACCESS=NOT_READY: cached repository has no origin remote."
if [[ "${origin_url}" == https://*:*@* ]]; then
  die "Refusing a Git remote URL containing embedded credentials."
fi
case "${origin_url}" in
  "git@github.com:${GITHUB_REPOSITORY}.git"|"https://github.com/${GITHUB_REPOSITORY}.git"|"https://github.com/${GITHUB_REPOSITORY}") ;;
  *) die "Cached repository origin does not match the workflow repository." ;;
esac
if [ -n "$(git -C "${repo_dir}" status --porcelain --untracked-files=all)" ]; then
  die "Cached repository has local changes; refusing to fetch into a dirty checkout."
fi



release_id_base="$(date -u +%Y%m%d%H%M%S)-${DEPLOY_SHA:0:12}"
release_id="${release_id_base}"
release_counter=0
while [ -e "${releases_dir}/${release_id}" ] || [ -L "${releases_dir}/${release_id}" ]; do
  release_counter=$((release_counter + 1))
  release_id="${release_id_base}-${release_counter}"
done
release_dir="${releases_dir}/${release_id}"
if [ "${db_mode}" != shun-column-only ]; then echo "DEPLOY_CANDIDATE_RELEASE=${release_dir}"; fi

echo "Node: $(node --version)"
echo "PM2: $(pm2 --version)"
echo "Release SHA: ${DEPLOY_SHA}"
echo "Previous release: ${previous_target}"

log_step "2/8" "Fetch the exact GitHub commit into the server-side cache"
fetch_exact_deploy_commit || die "Exact deployment commit fetch failed."
shun_pack_normal=false
if deploy_shun_normal_successor "${db_mode}" "${repo_dir}" "${previous_target}" "${previous_sha}" "${DEPLOY_SHA}"; then
  shun_pack_normal=true
else
  deploy_shun_release_floor_allows "${APP_DIR}" compatible "${DEPLOY_SHA}" \
    || die "Production candidate is refused by the Shun rollback floor."
  deploy_require_dark_pack_commit_mode "${db_mode}" "${repo_dir}" "${DEPLOY_SHA}" \
    || die "This revision requires the explicit dark Shun pack deployment mode, or does not support it."
fi
shun_pack_dark=false
if [ "${db_mode}" = shun-pack-dark ]; then
  shun_pack_dark=true
elif [ "${db_mode}" != shun-column-only ]; then
  prune_worktrees
  recover_abandoned_releases
fi

# A single reviewed code-only transition. Normal releases never take this path.
# Read-only evidence: 48818858106 (full diff), 48796033983 (transaction metadata),
# 48813610936 (notification compatibility). No generated SQL is executed.
deploy_verify_reviewed_shun_b2_drift() {
  local parents changed evidence
  local live='c5f96216fe5cb5144ec3be27a8d00fdf22155890'
  local base='c5f96216fe5cb5144ec3be27a8d00fdf22155890'
  local fingerprint='fc0f96d7d0b46e36c2f8ea1646af2fccfd62cc768a70caddf70d9b0c4f63a4894cf3ee8eff98d73bb6b6c38818d3d84b738a43205019782e191b1788d992ace8'
  [ "$1" = 2 ] && [ "${db_mode}" = shun-pack-dark ] &&
    [ "${previous_sha}" = "$live" ] && [ "${EXPECTED_PRODUCTION_SHA}" = "$live" ] || return 1
  shun_column_protected_head || return 1
  parents="$(git -C "${repo_dir}" show -s --format=%P "${DEPLOY_SHA}")" || return 1
  [ "$parents" = "$base" ] || return 1
  changed="$(git -C "${repo_dir}" diff --name-only "$base" "${DEPLOY_SHA}" --)" || return 1
  [ "$changed" = '.github/release/shun-production-readonly-entry.mjs
lib/shun-pack-runtime.ts
lib/shun-pack-service-attestation.ts
scripts/deploy-production-git.sh
tests/shun-pack-service-attestation.test.ts' ] || return 1
  deploy_skip_db_schema_guard "${repo_dir}" "$live" "${DEPLOY_SHA}" || return 1
  [ "$(readlink -f -- "${previous_target}/.env")" = "${shared_env_real}" ] || return 1
  evidence="$(
    set -o pipefail
    cd "${APP_DIR}" || exit 1
    {
      cat "${release_dir}/.github/release/production-migration-ledger-diagnostic-v2.mjs" &&
      printf '\n' &&
      tail -n +2 "${release_dir}/scripts/shun-reviewed-schema.mjs" &&
      printf '\n' &&
      cat "${release_dir}/.github/release/shun-production-readonly-entry.mjs"
    } | timeout --foreground 85s node --input-type=module - legacy-diff-listing 2>/dev/null
  )" || return 1
  [ "$(grep -x 'SHUN_PRODUCTION_CURRENT=.*' <<< "$evidence")" = "SHUN_PRODUCTION_CURRENT=$live" ] &&
    [ "$(grep -x 'SHUN_LEGACY_DIFF_REVIEW_SHA512=.*' <<< "$evidence")" = "SHUN_LEGACY_DIFF_REVIEW_SHA512=$fingerprint" ] &&
    [ "$(grep -x 'SHUN_LEGACY_DIFF_COUNT=.*' <<< "$evidence")" = "SHUN_LEGACY_DIFF_COUNT=47" ] || return 1
  echo "SHUN_PACK_ONETIME_LEGACY_FINGERPRINT=VERIFIED"
}


run_database_deployment_phase() {
if [ "${db_mode}" = skip-db ]; then
  deploy_skip_db_schema_guard "${repo_dir}" "${previous_sha}" "${DEPLOY_SHA}" \
    || die "The release is not eligible for --skip-db deployment."
  echo "SKIP_DB_SCHEMA_GUARD=PASS"
fi

log_step "3/8" "Create an isolated release worktree"
timeout --foreground --signal=TERM --kill-after=30s 2m \
  git -C "${repo_dir}" worktree add --detach "${release_dir}" "${DEPLOY_SHA}"
touch "${release_dir}/.deploy-in-progress"
release_head="$(git -C "${release_dir}" rev-parse HEAD 2>/dev/null || true)"
[ "${release_head}" = "${DEPLOY_SHA}" ] || die "Release worktree HEAD does not match DEPLOY_SHA."
deploy_require_shun_column_mode "${db_mode}" "${release_dir}/scripts/shun-escrow-column-only.version" \
  || die "Phase-A-only source requires its explicit protected schema-only mode."
if [ "${db_mode}" = shun-column-only ]; then
  deploy_require_reviewed_shun_live_sha "${release_dir}/scripts/shun-escrow-column-live-base.sha" "${previous_sha}" \
    || die "Live SHA does not match the old artifact verified by this candidate."
fi
if [ "${db_mode}" != shun-column-only ]; then
# Persist candidate identity before current/PM2 health probes need the marker.
# .deploy-in-progress still marks this release as unfinished until verification.
candidate_sha_tmp="${release_dir}/.deployed-sha.tmp"
printf '%s\n' "${DEPLOY_SHA}" > "${candidate_sha_tmp}"
mv -Tf -- "${candidate_sha_tmp}" "${release_dir}/.deployed-sha"
test -s "${release_dir}/.deployed-sha"
# Persist this deployment's exact immediate rollback target before current can
# ever switch. The shared previous-release pointer is only finalized on success
# and may otherwise refer to an older release after an interrupted deployment.
rollback_record_tmp="${release_dir}/.rollback-target.tmp"
printf '%s\n%s\n' "${previous_target}" "${previous_sha}" > "${rollback_record_tmp}"
mv -Tf -- "${rollback_record_tmp}" "${release_dir}/.rollback-target"
rollback_target="${previous_target}"
fi
if [ -e "${release_dir}/.env" ] || [ -L "${release_dir}/.env" ]; then
  die "Release source unexpectedly contains .env; refusing to overwrite it."
fi
ln -s -- "${shared_dir}/.env" "${release_dir}/.env"
release_env_real="$(readlink -f -- "${release_dir}/.env" 2>/dev/null || true)"
[ "${release_env_real}" = "${shared_env_real}" ] || die "Release .env does not point to shared/.env."
test -r "${release_dir}/.env"
test -s "${release_dir}/.env"
# Every child must load the selected shared configuration, never a stale URL
# inherited from the SSH/login shell before the strict TLS configuration.
unset DATABASE_URL

for required_path in package.json pnpm-lock.yaml server.ts ecosystem.config.js prisma/schema.prisma; do
  test -e "${release_dir}/${required_path}" || die "Release is missing required path: ${required_path}"
done

deploy_prescription_title_floor_allows "$shared_dir" "$release_dir" ||
  die "Candidate cannot read previously enabled lyric title schedules."
title_writes_previous="$(deploy_prescription_title_writes_flag "$previous_target")" || die "Previous title write flag is indeterminate."
title_writes_candidate="$(deploy_prescription_title_writes_flag "$release_dir")" || die "Candidate title write flag is indeterminate."
if [ "$title_writes_candidate" = 1 ]; then
  deploy_prescription_title_reader_present "$release_dir" || die "Title writer lacks reader capability."
fi
if [ "$title_writes_previous" = 0 ] && [ "$title_writes_candidate" = 1 ]; then
  deploy_prescription_title_writes_first_enable_allowed "$db_mode" "${FIRST_SPECIAL_PRESCRIPTION_TITLE_WRITES:-0}" "$previous_sha" "$EXPECTED_PRODUCTION_SHA" "$previous_target" "$release_dir" ||
    die "First lyric title write requires protected skip-db approval and a compatible exact live reader."
fi

# Any first prescription activation must be explicit, pinned, and app-only.
prescription_previous="$(deploy_special_prescription_web_flag "$previous_target")" || die "Previous prescription runtime flag is indeterminate."
prescription_candidate="$(deploy_special_prescription_web_flag "$release_dir")" || die "Candidate prescription runtime flag is indeterminate."
if [ "$prescription_previous" = 0 ] && [ "$prescription_candidate" = 1 ]; then
  [ "$db_mode" = skip-db ] && [ "${FIRST_SPECIAL_PRESCRIPTION_ENABLE:-0}" = 1 ] &&
    [ "$previous_sha" = 8ab5d9fd8d7f1395d4ccbc800d60656b301a59c9 ] ||
    die "First prescription activation requires protected skip-db approval and the reviewed live base."
fi

# Reject an unreviewed first activation before any database phase or live switch.
salary_previous_flag="$(deploy_frame_salary_web_flag "$previous_target")" || die "Previous Web creator salary flag is indeterminate."
salary_candidate_flag="$(deploy_frame_salary_web_flag "$release_dir")" || die "Candidate Web creator salary flag is indeterminate."
salary_enable_floor='fedddab1c078be545a9414eddd09bf70c46fd0e6'
salary_explicit_approval="${FIRST_CREATOR_SALARY_ENABLE:-0}"
deploy_frame_salary_first_enable_allowed "$salary_previous_flag" "$salary_candidate_flag" "$db_mode" "$salary_explicit_approval" "$previous_sha" "$salary_enable_floor" \
  || die "First creator salary activation requires explicit protected skip-db approval and exact reviewed live floor."

# Post-review recording and aggregation are separate app-only approvals.
# The full additive DDL must already be live on the compatible artifact.
# No application release in this stage may enable archival.
post_review_previous="$(deploy_post_review_flags "$previous_target")" || die "Previous post review flags are indeterminate."
post_review_candidate="$(deploy_post_review_flags "$release_dir")" || die "Candidate post review flags are indeterminate."
post_review_first_record=false
post_review_first_aggregate=false
deploy_post_review_record_transition_allowed "$post_review_previous" "$post_review_candidate" "$db_mode" "${FIRST_POST_REVIEW_RECORD_ENABLE:-0}" "$previous_sha" "$EXPECTED_PRODUCTION_SHA" "${FIRST_POST_REVIEW_AGGREGATE_ENABLE:-0}" ||
  die "Post review first recording/aggregation requires its own explicit exact live approval and unmodified archive-off state."
if [ "$post_review_previous" = 000 ] && [ "$post_review_candidate" = 100 ]; then
  deploy_post_review_dark_source_compatible "$previous_target" "$release_dir" || die "Live release is not the reviewed compatible post review dark source."
  deploy_post_review_live_flags_match 000 allow-absent || die "Live post review processes are not both dark."
  post_review_first_record=true
elif [ "$post_review_previous" = 100 ] && [ "$post_review_candidate" = 110 ]; then
  deploy_post_review_dark_source_compatible "$previous_target" "$release_dir" || die "Live release is not the reviewed compatible post review recording source."
  deploy_post_review_live_flags_match 100 || die "Live post review processes are not both recording-only."
  deploy_post_review_dump_matches "$PM2_APP_NAME" 100 && deploy_post_review_dump_matches instagram-sync-worker 100 ||
    die "Live post review restart snapshots are not both recording-only."
  post_review_first_aggregate=true
fi

# Topic suggestion does not need a database phase after its additive schema
# is live. An accidental full-deploy push may not open this feature.
topic_previous_flag="$(deploy_topic_suggestion_flag "$previous_target" "$PM2_APP_NAME")" || die "Previous topic suggestion flag is indeterminate."
topic_candidate_flag="$(deploy_topic_suggestion_flag "$release_dir" "$PM2_APP_NAME")" || die "Candidate topic suggestion flag is indeterminate."
deploy_topic_suggestion_flag "$previous_target" instagram-sync-worker >/dev/null &&
  deploy_topic_suggestion_flag "$release_dir" instagram-sync-worker >/dev/null ||
  die "Topic suggestion must remain disabled on the Worker."
if [ "$topic_previous_flag" = 0 ] && [ "$topic_candidate_flag" = 1 ]; then
  [[ "$db_mode" == skip-db && "$previous_sha" =~ ^[0-9a-f]{40}$ && "$previous_sha" == "$EXPECTED_PRODUCTION_SHA" ]] ||
    die "First topic suggestion activation requires the exact protected skip-db release."
  deploy_topic_suggestion_dark_live_matches || die "Prior topic suggestion process or reboot snapshot is not dark."
  echo "TOPIC_SUGGESTION_DARK_PREFLIGHT=PASS"
fi

# Material reminder does not need a database phase after its additive schema
# is live. An accidental full-deploy push may not open this feature.
material_previous_flag="$(deploy_material_reminder_flag "$previous_target" "$PM2_APP_NAME")" || die "Previous material reminder flag is indeterminate."
material_candidate_flag="$(deploy_material_reminder_flag "$release_dir" "$PM2_APP_NAME")" || die "Candidate material reminder flag is indeterminate."
deploy_material_reminder_flag "$previous_target" instagram-sync-worker >/dev/null &&
  deploy_material_reminder_flag "$release_dir" instagram-sync-worker >/dev/null ||
  die "Material reminder must remain disabled on the Worker."
if [ "$material_previous_flag" = 0 ] && [ "$material_candidate_flag" = 1 ]; then
  [[ "$db_mode" == skip-db && "$previous_sha" =~ ^[0-9a-f]{40}$ && "$previous_sha" == "$EXPECTED_PRODUCTION_SHA" ]] ||
    die "First material reminder activation requires the exact protected skip-db release."
  deploy_material_reminder_dark_live_matches || die "Prior material reminder process or reboot snapshot is not dark."
  echo "MATERIAL_REMINDER_DARK_PREFLIGHT=PASS"
fi

log_step "4/8" "Install exact dependencies from the shared pnpm store and generate Prisma"
pnpm_store_dir="${shared_dir}/pnpm-store"
test -w "${shared_dir}" || die "Shared directory is not writable for the pnpm store."
install -d -m 755 "${pnpm_store_dir}"
test -d "${pnpm_store_dir}" || die "Unable to create the shared pnpm store: ${pnpm_store_dir}"
test -w "${pnpm_store_dir}" || die "Shared pnpm store is not writable: ${pnpm_store_dir}"
cd "${release_dir}"
package_manager="$(node -e 'process.stdout.write(String(require("./package.json").packageManager || ""))')"
case "${package_manager}" in
  pnpm@*) expected_pnpm_version="${package_manager#pnpm@}" ;;
  *) die "package.json must declare an exact pnpm version via packageManager." ;;
esac
if [[ "${expected_pnpm_version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then :; else
  die "package.json must declare a concrete pnpm version; found ${package_manager}."
fi

pnpm_installation_version=""
if command -v pnpm >/dev/null 2>&1; then
  pnpm_installation_version="$(pnpm --version || true)"
fi
if [ "${pnpm_installation_version}" = "${expected_pnpm_version}" ]; then
  PNPM_CMD=(pnpm)
elif command -v corepack >/dev/null 2>&1; then
  corepack_cache_dir="${shared_dir}/corepack"
  install -d -m 755 "${corepack_cache_dir}"
  test -w "${corepack_cache_dir}" || die "Shared Corepack cache is not writable: ${corepack_cache_dir}"
  export COREPACK_HOME="${corepack_cache_dir}"
  export COREPACK_ENABLE_PROJECT_SPEC=1
  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  PNPM_CMD=(corepack pnpm)
else
  die "pnpm ${expected_pnpm_version} is unavailable and corepack is not installed."
fi

pnpm_with_timeout() {
  local duration="$1"
  shift
  timeout --foreground --signal=TERM --kill-after=30s "${duration}" "${PNPM_CMD[@]}" --config.store-dir="${pnpm_store_dir}" "$@"
}

pnpm_run() {
  if [ "${1:-}" = prisma ] && [ "${2:-}" = migrate ] && [ "${3:-}" = deploy ] && [ -n "${lottery_migration_timeout_seconds:-}" ]; then
    pnpm_with_timeout "${lottery_migration_timeout_seconds}s" "$@"
  else
    pnpm_with_timeout 20m "$@"
  fi
}

if ! actual_pnpm_version="$(pnpm_with_timeout 2m --version)"; then
  die "Unable to activate pnpm ${expected_pnpm_version} through ${PNPM_CMD[*]}."
fi
[ "${actual_pnpm_version}" = "${expected_pnpm_version}" ] || die "pnpm ${expected_pnpm_version} is required by package.json; found ${actual_pnpm_version}."
if [ -n "${PNPM_HOME:-}" ] &&
   [ "$(readlink -f -- "${PNPM_HOME}" 2>/dev/null || true)" = "$(readlink -f -- "${pnpm_store_dir}" 2>/dev/null || true)" ]; then
  die "PNPM_HOME must not point at the shared pnpm store."
fi
echo "pnpm: ${actual_pnpm_version} (runner: ${PNPM_CMD[*]})"
echo "pnpm store: ${pnpm_store_dir}"
install_started="$(date +%s)"
pnpm_with_timeout 12m install --frozen-lockfile --prefer-offline --store-dir "${pnpm_store_dir}"
test -d node_modules
echo "Dependency install completed in $(( $(date +%s) - install_started ))s."
pnpm_with_timeout 3m prisma generate

if [ "${db_mode}" = shun-column-only ]; then
  deploy_run_shun_column_only shun_column_snapshot shun_column_protected_head shun_column_inspect shun_column_migrate
  return
fi

if [ "${shun_pack_dark}" = true ]; then
  dark_pack_state="$(deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect)" \
    || die "Dark Shun pack read-only gate refused; no database migration or process stop attempted."
  if [ "${dark_pack_state}" = ALL_REVIEWED_B_APPLIED ]; then
    deploy_require_dark_pack_compatible_target "${previous_target}" \
      || die "Current is not a supported dark B1 rollback target; refusing code-only deployment."
    deploy_skip_db_schema_guard "${repo_dir}" "${previous_sha}" "${DEPLOY_SHA}" \
      || die "Dark code-only source differs in schema or migrations from its rollback target."
    if migration_shape_output="$(pnpm_with_timeout 60s exec prisma migrate diff \
      --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code 2>&1)"; then
      :
    else
      migration_shape_status="$?"
      printf '%s\n' "$migration_shape_output" |
        deploy_report_shun_schema_diff_failure "$migration_shape_status" prisma/schema.prisma >&2
      deploy_verify_reviewed_shun_b2_drift "$migration_shape_status" ||
      die "Installed schema is not the exact compatible dark release shape."
    fi
    echo "SHUN_PACK_DARK_CODE_ONLY=VERIFIED"
  fi
fi

log_step "5/8" "Build the release before touching current"
build_started="$(date +%s)"
build_node_options="${BUILD_NODE_OPTIONS:---max-old-space-size=4096}"
echo "Node build options: ${build_node_options}"
export NODE_OPTIONS="${build_node_options}"
pnpm_run build
test -s "${release_dir}/.next/BUILD_ID"
test -d "${release_dir}/.next/static"
test -d "${release_dir}/public"
echo "Build completed successfully in $(( $(date +%s) - build_started ))s."
if [ "${shun_pack_dark}" = true ] && [ "${dark_pack_state}" = ALL_REVIEWED_B_APPLIED ]; then
  verified="$(deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect)" \
    || die "Dark code-only preflight could not be renewed."
  [ "${verified}" = ALL_REVIEWED_B_APPLIED ] && deploy_require_dark_pack_compatible_target "${previous_target}" \
    || die "Dark code-only state changed; refusing the release switch."
  if pnpm_with_timeout 60s exec prisma migrate diff \
    --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code >/dev/null 2>&1; then
    :
  else
    deploy_verify_reviewed_shun_b2_drift "$?" || die "Installed schema drifted before the code-only switch."
  fi
  db_mode=skip-db
fi

if [ "$post_review_first_record" = true ]; then
  # The deployment lock and exact CAS are already held. This proof issues
  # only SELECTs and must run before stopping a process or touching current.
  pnpm_with_timeout 45s exec tsx scripts/check-post-review-record-activation.ts ||
    die "Read-only actual post review schema/ledger proof failed; refusing record-only activation."
elif [ "$post_review_first_aggregate" = true ]; then
  # Reuse the exact schema/ledger/control proof and verify the current
  # real Post queue and eligible-reviewer snapshot inside the existing
  # bootstrap limits. A zero natural event count is a valid observation.
  pnpm_with_timeout 45s exec tsx scripts/check-post-review-record-activation.ts aggregate ||
    die "Read-only actual post review aggregate bootstrap proof failed; refusing activation."
fi

# Only manage an intentionally enabled worker; first rollout leaves gateway unchanged.
if systemctl is-enabled --quiet ecfc-packet-http.service 2>/dev/null; then
  packet_http_initial_drain_in_progress=true
  packet_http_stop || die "Unable to drain the isolated packet service; no migration or release switch attempted."
  packet_http_initial_drain_in_progress=false
fi

if [ "${db_mode}" = skip-db ]; then
  log_step "6/8" "Skip all database migration and maintenance phases"
  echo "DATABASE MIGRATION: SKIPPED"
  echo "DATABASE WRITE MAINTENANCE: SKIPPED"
  echo "PRISMA_MIGRATE_DEPLOY_EXECUTED=NO"
  echo "NOTIFICATION_INTEGRITY_EXECUTED=NO"
  echo "OTHER_DB_MAINTENANCE_EXECUTED=NO"
  echo "Skipped steps: migration:check:mysql (static check), check-topic-lottery-maintenance.mjs (file-only gate), prisma migrate deploy, notification:integrity (read-only), prisma migrate status (read-only)."
  deploy_create_db_maintenance_hold "${db_maintenance_hold_file}" "${DEPLOY_SHA}" \
    || die "Unable to pause automatic database maintenance for the new app process."
  db_maintenance_hold_owned=true
else
  log_step "5/8" "Stop legacy Web/Worker processes and establish the cross-instance maintenance drain"
  # This filesystem-only gate must pass before stopping the live application.
  pnpm_with_timeout 1m migration:check:mysql
  if [ "${shun_pack_dark}" = true ]; then
    [ "$(deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect)" = SOLE_REVIEWED_B_PENDING ] \
      || die "Dark Shun pack read-only gate changed; no database migration or process stop attempted."
    # Continue standard full deployment now that the separately gated source is safe.
    db_mode=full
  fi
  stop_legacy_web_app
  stop_legacy_instagram_worker
  start_instagram_maintenance_drain \
    || die "Instagram Worker maintenance drain could not be proven; refusing migration and release switch."
  log_step "6/8" "Apply migrations and verify database state before current switch"
  assert_instagram_maintenance_drain_live
  pnpm_run exec tsx scripts/check-instagram-lease-generation-migration.ts before
  if ! lottery_migration_timeout_seconds="$(DEPLOY_SHA="${DEPLOY_SHA}" EXPECTED_PRODUCTION_SHA="${EXPECTED_PRODUCTION_SHA}" node scripts/check-topic-lottery-maintenance.mjs "${previous_target}" "${release_dir}")"; then
    die "Lottery migration maintenance approval is missing/invalid; refusing ALL migration execution."
  fi
  [[ "${lottery_migration_timeout_seconds}" =~ ^[0-9]+$ ]] || die "Lottery migration timeout guard returned invalid output."
  assert_instagram_maintenance_drain_live
  if [ "${shun_pack_dark}" = true ]; then
    [ "$(deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect)" = SOLE_REVIEWED_B_PENDING ] \
      || die "Dark Shun pack ledger changed after drain; refusing database migration."
  fi
  if [ "${shun_pack_dark}" = true ]; then
    database_migration_started=true
    node scripts/run-shun-column-prisma-group.mjs 60000 "${PNPM_CMD[@]}" \
      "--config.store-dir=${pnpm_store_dir}" prisma migrate deploy
    [ "$(deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect)" = ALL_REVIEWED_B_APPLIED ] \
      || die "Dark B1 exact completed migrations could not be verified; no release switch attempted."
    pnpm_run exec tsx scripts/check-instagram-lease-generation-migration.ts after
    assert_instagram_maintenance_drain_live
    pnpm_run notification:integrity
  else
    assert_instagram_maintenance_drain_live
    database_migration_started=true
    pnpm_run prisma migrate deploy
    pnpm_run exec tsx scripts/check-instagram-lease-generation-migration.ts after
    assert_instagram_maintenance_drain_live
    pnpm_run notification:integrity
  fi
  if ! migration_status_output="$(pnpm_with_timeout 2m prisma migrate status 2>&1)"; then
    printf '%s\n' "${migration_status_output}" \
      | sed -E 's#(mysql|postgresql|postgres)://[^[:space:]]+#\1://[REDACTED]#g' >&2
    die "Read-only Prisma migration status failed after the bounded migration step."
  fi
  if ! deploy_migration_status_is_up_to_date "${migration_status_output}"; then
    printf '%s\n' "${migration_status_output}" \
      | sed -E 's#(mysql|postgresql|postgres)://[^[:space:]]+#\1://[REDACTED]#g' >&2
    die "Production migrations are not explicitly up to date after the migration step."
  fi
  echo "Prisma migration status is up to date."
  assert_instagram_maintenance_drain_live
  database_migration_completed=true
fi
}

atomic_switch() {
  deploy_atomic_switch "$1" "${current_link}" "${releases_dir}"
}

read_pm2_snapshot() {
  local app_name="$1" pm2_json pm2_snapshot
  if ! pm2_json="$(pm2 jlist)"; then
    echo "Unable to read PM2 process list." >&2
    return 1
  fi
  if ! pm2_snapshot="$(printf '%s' "${pm2_json}" | node -e '
    let raw = "";
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", () => {
      try {
        const appName = process.argv[1];
        const app = JSON.parse(raw).find((entry) => entry.name === appName);
        if (!app) process.exit(1);
        const env = app.pm2_env || {};
        process.stdout.write(JSON.stringify({
          cwd: env.pm_cwd || "",
          script: env.pm_exec_path || "",
          args: Array.isArray(env.args) ? env.args.join(" ") : String(env.args || ""),
          status: env.status || "",
          pid: Number(app.pid || env.pid || 0),
          deploySha: env.DEPLOY_SHA || "",
        }));
      } catch {
        process.exit(2);
      }
    });
  ' "${app_name}")"; then
    echo "PM2 app ${app_name} is not present in the process list." >&2
    return 1
  fi
  pm2_cwd="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).cwd)' "${pm2_snapshot}")"
  pm2_script="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).script)' "${pm2_snapshot}")"
  pm2_args="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).args)' "${pm2_snapshot}")"
  pm2_status="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).status)' "${pm2_snapshot}")"
  pm2_pid="$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1]).pid))' "${pm2_snapshot}")"
  pm2_deploy_sha="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).deploySha)' "${pm2_snapshot}")"
}

pm2_app_exists() {
  local app_name="$1" pm2_json pm2_status
  if ! pm2_json="$(pm2 jlist)"; then
    return 2
  fi
  if printf '%s' "${pm2_json}" | node -e '
    let raw = "";
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", () => {
      try {
        const exists = JSON.parse(raw).some((entry) => entry.name === process.argv[1]);
        process.exit(exists ? 0 : 1);
      } catch {
        process.exit(2);
      }
    });
  ' "${app_name}"; then
    return 0
  else
    pm2_status=$?
    [ "${pm2_status}" -eq 1 ] && return 1
    return 2
  fi
}

pm2_script_is_npm() {
  case "$1" in
    npm|*/npm|npm.cmd|*/npm.cmd) return 0 ;;
    *) return 1 ;;
  esac
}

pm2_is_current_release() {
  local app_name="$1" release_sha="$2" active_target actual_cwd
  [ "${pm2_cwd}" = "${current_link}" ] || return 1
  [ "${pm2_status}" = "online" ] || return 1
  [ "${pm2_pid}" -gt 0 ] || return 1
  [ "${pm2_deploy_sha}" = "${release_sha}" ] || return 1
  active_target="$(deploy_current_target "${current_link}")"
  actual_cwd="$(readlink "/proc/${pm2_pid}/cwd" 2>/dev/null || true)"
  actual_cwd="${actual_cwd% (deleted)}"
  [ "$(deploy_normalize_path "${actual_cwd}")" = "${active_target}" ] || return 1

  case "${app_name}" in
    "${PM2_APP_NAME}")
      pm2_script_is_npm "${pm2_script}" || return 1
      [ "${pm2_args}" = "run start" ]
      ;;
    instagram-sync-worker)
      case "${pm2_script}" in
        */node_modules/tsx/dist/cli.mjs|node_modules/tsx/dist/cli.mjs) ;;
        *) return 1 ;;
      esac
      [ "${pm2_args}" = "scripts/instagram-sync-worker.ts" ]
      ;;
    *) return 1 ;;
  esac
}

reload_pm2() {
  local app_name="$1" release_sha="$2" exists_status attempt pm2_action pm2_config pm2_exit pm2_timeout
  case "${app_name}" in
    "${PM2_APP_NAME}"|instagram-sync-worker) ;;
    *)
      echo "Refusing to operate on PM2 process ${app_name}; it is not in the release allowlist." >&2
      return 78
      ;;
  esac
  if [ "${app_name}" = "instagram-sync-worker" ] && ! node <<'NODE'
const config = require('./ecosystem.config.js');
const matches = Array.isArray(config.apps) ? config.apps.filter((app) => app.name === 'instagram-sync-worker') : [];
if (matches.length !== 1 || matches[0].args !== 'scripts/instagram-sync-worker.ts' || Number(matches[0].kill_timeout) < 360_000) {
  process.exit(1);
}
NODE
  then
    echo "Instagram worker graceful-shutdown configuration is missing or unsafe." >&2
    return 78
  fi
  export NODE_ENV=production
  export DEPLOY_SHA="${release_sha}"
  export PORT="${APP_PORT}"
  cd "${current_link}"
  test -f ecosystem.config.js
  test -r .env
  test -s .env
  # Validate the complete paired configuration before touching either PM2 app.
  if ! node <<'RANKING_NODE'
const config = require('./ecosystem.config.js');
const rankingKeys = [
  'ANGEL_GIFT_RANKING_CAPTURE_ENABLED', 'ANGEL_GIFT_RANKING_WORKER_ENABLED',
  'ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED', 'ANGEL_GIFT_RANKING_READ_ENABLED',
  'ANGEL_GIFT_RANKING_BACKFILL_ENABLED', 'ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED',
  'ANGEL_GIFT_RANKING_REPAIR_ENABLED',
];
try {
  const rankingConfigFor = name => {
    const selected = config.apps.filter(value => value.name === name);
    if (selected.length !== 1) throw Error();
    const flags = Object.fromEntries(rankingKeys.map(key => [key,selected[0].env?.[key] ?? "0"]));
    if (Object.values(flags).some(value => !["0","1"].includes(value))) throw Error();
    return flags;
  };
  const rankingWeb = rankingConfigFor("easonfansclub"), rankingWorker = rankingConfigFor("instagram-sync-worker");
  if (rankingWeb.ANGEL_GIFT_RANKING_CAPTURE_ENABLED !== rankingWorker.ANGEL_GIFT_RANKING_CAPTURE_ENABLED ||
      rankingWorker.ANGEL_GIFT_RANKING_CAPTURE_ENABLED !== rankingWorker.ANGEL_GIFT_RANKING_WORKER_ENABLED ||
      (rankingWeb.ANGEL_GIFT_RANKING_READ_ENABLED === "1" && rankingWeb.ANGEL_GIFT_RANKING_CAPTURE_ENABLED !== "1") ||
      (rankingWorker.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED === "1" && rankingWorker.ANGEL_GIFT_RANKING_WORKER_ENABLED !== "1")) throw Error();
  for (const flags of [rankingWeb, rankingWorker]) {
    if (flags.ANGEL_GIFT_RANKING_REPAIR_ENABLED !== "0" || flags.ANGEL_GIFT_RANKING_BACKFILL_ENABLED !== "0" || flags.ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED !== "0") throw Error();
  }
  if (rankingWeb.ANGEL_GIFT_RANKING_WORKER_ENABLED !== "0" || rankingWeb.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED !== "0" || rankingWorker.ANGEL_GIFT_RANKING_READ_ENABLED !== "0") throw Error();
  const voiceKeys = ['VOICE_COMMENT_RUNTIME_ENABLED','VOICE_COMMENT_WORKER_ENABLED','VOICE_COMMENT_RELEASE_READY','VOICE_COMMENT_TRANSCRIPTION_READY'];
  const voiceFor = name => {
    const selected = config.apps.filter(app => app.name === name);
    if (selected.length !== 1) throw Error();
    const values = voiceKeys.map(key => selected[0].env?.[key] ?? "0");
    if (values.some(value => !["0","1"].includes(value))) throw Error();
    return values;
  };
  const [webRuntime,webWorker,webReady,webTranscript] = voiceFor("easonfansclub");
  const [workerRuntime,workerWorker,workerReady,workerTranscript] = voiceFor("instagram-sync-worker");
  if (webWorker !== "0" || webRuntime !== workerRuntime || workerWorker !== workerRuntime ||
      webReady !== workerReady || (webReady === "1" && webRuntime !== "1") ||
      (webTranscript === "1" && webReady !== "1") || workerTranscript !== "0") throw Error();
} catch {
  process.exitCode = 1;
}
RANKING_NODE
  then
    echo "Angel Gift ranking paired configuration is missing or unsafe." >&2
    return 78
  fi
  if pm2_app_exists "${app_name}"; then
    if [ "${app_name}" = "instagram-sync-worker" ]; then
      echo "Gracefully restarting only PM2 app ${app_name} from the selected release configuration."
      pm2_action=restart
    else
      read_pm2_snapshot "${app_name}" || return 1
      case "${pm2_status}" in
        stopped)
          echo "Restarting stopped PM2 app ${app_name} from the selected release configuration."
          pm2_action=restart
          ;;
        online)
          echo "Reloading only PM2 app ${app_name} from the selected release configuration."
          pm2_action=reload
          ;;
        *)
          echo "PM2 app ${app_name} is in unexpected state ${pm2_status}; refusing to reload it." >&2
          return 1
          ;;
      esac
    fi
  else
    exists_status=$?
    if [ "${exists_status}" -ne 1 ]; then
      echo "PM2 process list is invalid; refusing to create or duplicate a process." >&2
      return 1
    fi
    echo "Starting missing allowlisted PM2 app ${app_name} from ecosystem.config.js."
    pm2_action=start
  fi
  # Make the release identity explicit in the selected app's ecosystem env.
  # Do not rely on PM2 merging shell exports into an existing ecosystem app.
  pm2_config="$(mktemp "${current_link}/.pm2-release-env.XXXXXX.json")" || return 1
  if ! node - "${app_name}" "${release_sha}" "${APP_PORT}" "${pm2_config}" "${db_mode}" "${db_maintenance_hold_file}" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
try {
  const [appName, releaseSha, port, output, dbMode, maintenanceHoldFile] = process.argv.slice(2);
  if (!/^[0-9a-f]{40}$/.test(releaseSha) || !/^[0-9]+$/.test(port)) throw new Error();
  if (dbMode !== 'full' && dbMode !== 'skip-db') throw new Error();
  const config = require(path.resolve('ecosystem.config.js'));
  const matches = Array.isArray(config.apps) ? config.apps.filter(app => app.name === appName) : [];
  if (matches.length !== 1) throw new Error();
  const app = matches[0];
  const materialConfigured = app.env?.MATERIAL_REDEMPTION_POPUP_ENABLED;
  const materialReminder = materialConfigured === undefined ? '0' : materialConfigured;
  if (!['0', '1'].includes(materialReminder) || (appName !== 'easonfansclub' && materialReminder !== '0')) throw Error();
  const topicConfigured = app.env?.TOPIC_SUGGESTION_ENABLED;
  const topicSuggestion = topicConfigured === undefined ? '0' : topicConfigured;
  if (!['0', '1'].includes(topicSuggestion) || (appName !== 'easonfansclub' && topicSuggestion !== '0')) throw Error();
  const postReviewFlags = Object.fromEntries([
    'POST_REVIEW_AGGREGATE_RECORD_EVENTS', 'POST_REVIEW_AGGREGATE_ENABLED', 'POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED',
  ].map(key => {
    const configured = app.env?.[key];
    if (configured !== undefined && configured !== 'true' && configured !== 'false') throw Error();
    return [key, configured ?? 'false'];
  }));
  // Explicitly clear inherited ranking flags on dark releases and rollback.
  const rankingFlags = Object.fromEntries([
    'ANGEL_GIFT_RANKING_CAPTURE_ENABLED', 'ANGEL_GIFT_RANKING_WORKER_ENABLED',
    'ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED', 'ANGEL_GIFT_RANKING_READ_ENABLED',
    'ANGEL_GIFT_RANKING_BACKFILL_ENABLED', 'ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED', 'ANGEL_GIFT_RANKING_REPAIR_ENABLED',
  ].map(key => {
    const value = app.env?.[key] ?? "0";
    if (!["0", "1"].includes(value)) throw Error();
    return [key, value];
  }));
  if (rankingFlags.ANGEL_GIFT_RANKING_BACKFILL_ENABLED !== "0" || rankingFlags.ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED !== "0" || rankingFlags.ANGEL_GIFT_RANKING_REPAIR_ENABLED !== "0" ||
      (appName === "easonfansclub" && (rankingFlags.ANGEL_GIFT_RANKING_WORKER_ENABLED !== "0" || rankingFlags.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED !== "0")) ||
      (appName !== "easonfansclub" && rankingFlags.ANGEL_GIFT_RANKING_READ_ENABLED !== "0")) throw Error();

  // Explicitly clear all inherited voice flags on dark artifacts and rollback.
  const voiceFlags = Object.fromEntries(['VOICE_COMMENT_RUNTIME_ENABLED','VOICE_COMMENT_WORKER_ENABLED','VOICE_COMMENT_RELEASE_READY','VOICE_COMMENT_TRANSCRIPTION_READY'].map(key => {
    const value = app.env?.[key] ?? "0";
    if (!["0","1"].includes(value)) throw Error();
    return [key,value];
  }));
  if ((appName === "easonfansclub" && voiceFlags.VOICE_COMMENT_WORKER_ENABLED !== "0") ||
      (appName !== "easonfansclub" && (voiceFlags.VOICE_COMMENT_WORKER_ENABLED !== voiceFlags.VOICE_COMMENT_RUNTIME_ENABLED || voiceFlags.VOICE_COMMENT_TRANSCRIPTION_READY !== "0")) ||
      (voiceFlags.VOICE_COMMENT_RELEASE_READY === "1" && voiceFlags.VOICE_COMMENT_RUNTIME_ENABLED !== "1") ||
      (voiceFlags.VOICE_COMMENT_TRANSCRIPTION_READY === "1" && voiceFlags.VOICE_COMMENT_RELEASE_READY !== "1")) throw Error();

  // PM2 merges old process environments. Override a stale connection URL
  // explicitly from the selected release's existing shared configuration.
  const databaseUrl = require('dotenv').parse(fs.readFileSync('.env')).DATABASE_URL;
  if (typeof databaseUrl !== 'string' || new URL(databaseUrl).protocol !== 'mysql:') throw new Error();
  fs.writeFileSync(output, JSON.stringify({ apps: [{
    ...app,
    env: {
      ...app.env,
      // Always override inherited values, including rollback to a dark artifact.
      TOPIC_SUGGESTION_ENABLED: topicSuggestion,
      ...postReviewFlags,
      MATERIAL_REDEMPTION_POPUP_ENABLED: materialReminder,
      NODE_ENV: 'production',
      ...rankingFlags,
      ...voiceFlags,
      ...(appName === 'easonfansclub' ? {
        PORT: port, FRAME_CREATOR_WEEKLY_SALARY_V2: app.env?.FRAME_CREATOR_WEEKLY_SALARY_V2 === "1" ? "1" : "0",
      } : {}),
      ...(appName === 'easonfansclub' ? {
        DAILY_PRESCRIPTION_SPECIAL_V2: app.env?.DAILY_PRESCRIPTION_SPECIAL_V2 === "1" ? "1" : "0",
        DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES: app.env?.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES === "1" ? "1" : "0",
      } : {}),
      DEPLOY_SHA: releaseSha,
      DATABASE_URL: databaseUrl,
      DEPLOY_DB_MAINTENANCE_HOLD_FILE: dbMode === 'skip-db' ? maintenanceHoldFile : '',
    },
  }] }), { mode: 0o600 });
} catch {
  process.stderr.write('Unable to prepare selected PM2 app environment.\n');
  process.exitCode = 1;
}
NODE
  then
    rm -f -- "${pm2_config}"
    return 1
  fi
  pm2_timeout=2m
  [ "${app_name}" != "instagram-sync-worker" ] || pm2_timeout=8m
  if deploy_run_pm2_reload "${app_name}" "${pm2_timeout}" pm2 "${pm2_action}" "${pm2_config}" --only "${app_name}" --update-env; then
    pm2_exit=0
  else
    pm2_exit=$?
  fi
  rm -f -- "${pm2_config}" || return 1
  [ "${pm2_exit}" -eq 0 ] || return "${pm2_exit}"
  for attempt in $(seq 1 30); do
    if read_pm2_snapshot "${app_name}" && pm2_is_current_release "${app_name}" "${release_sha}"; then
      if [ "$app_name" = "$PM2_APP_NAME" ]; then
        local salary_target_flag
        salary_target_flag="$(deploy_frame_salary_web_flag "$(deploy_current_target "$current_link")")" || return 1
        if ! deploy_frame_salary_web_proc_matches "$pm2_pid" "$salary_target_flag"; then sleep 1; continue; fi
        echo "CREATOR_SALARY_WEB_FLAG=$salary_target_flag"
        local prescription_target_flag
        prescription_target_flag="$(deploy_special_prescription_web_flag "$(deploy_current_target "$current_link")")" || return 1
        if ! deploy_special_prescription_web_proc_matches "$pm2_pid" "$prescription_target_flag"; then sleep 1; continue; fi
        echo "SPECIAL_PRESCRIPTION_WEB_FLAG=$prescription_target_flag"
        local title_writes_target_flag
        title_writes_target_flag="$(deploy_prescription_title_writes_flag "$(deploy_current_target "$current_link")")" || return 1
        if ! deploy_prescription_title_writes_proc_matches "$pm2_pid" "$title_writes_target_flag"; then sleep 1; continue; fi
        echo "SPECIAL_PRESCRIPTION_TITLE_WRITES_WEB_FLAG=$title_writes_target_flag"
      fi
      local post_review_target
      post_review_target="$(deploy_post_review_flags "$(deploy_current_target "$current_link")")" || return 1
      if ! deploy_post_review_proc_matches "$pm2_pid" "$post_review_target"; then sleep 1; continue; fi
      echo "POST_REVIEW_PROCESS_FLAGS app=${app_name} flags=${post_review_target}"
      local topic_target_flag
      topic_target_flag="$(deploy_topic_suggestion_flag "$(deploy_current_target "$current_link")" "$app_name")" || return 1
      if ! deploy_topic_suggestion_proc_matches "$pm2_pid" "$topic_target_flag"; then sleep 1; continue; fi
      echo "TOPIC_SUGGESTION_PROCESS_FLAG app=${app_name} flag=${topic_target_flag}"
      local material_target_flag
      material_target_flag="$(deploy_material_reminder_flag "$(deploy_current_target "$current_link")" "$app_name")" || return 1
      if ! deploy_material_reminder_proc_matches "$pm2_pid" "$material_target_flag"; then sleep 1; continue; fi
      echo "MATERIAL_REMINDER_PROCESS_FLAG app=${app_name} flag=${material_target_flag}"
      echo "PM2_RELEASE_SHA_MATCH app=${app_name} sha=${release_sha}"
      # systemd starts PM2 with `pm2 resurrect`, which only restores the dump
      # written by `pm2 save`. Persist here, at the single choke point every
      # deploy path funnels through: the full database phase reloads one app
      # directly, while app-only deploys go through reload_release_processes.
      # Without it the dump keeps its last manual snapshot and a server reboot
      # restores stale env, silently dropping feature flags added by this
      # deploy (root cause of the 2026-11-28 SHUN_ITEMS_ENABLED incident).
      if pm2 save >/dev/null 2>&1; then
        echo "PM2_PROCESS_LIST_SAVED app=${app_name}"
        deploy_topic_suggestion_dump_matches "$app_name" "$topic_target_flag" || return 1
        echo "TOPIC_SUGGESTION_DUMP_FLAG app=${app_name} flag=${topic_target_flag}"
        deploy_material_reminder_dump_matches "$app_name" "$material_target_flag" || return 1
        echo "MATERIAL_REMINDER_DUMP_FLAG app=${app_name} flag=${material_target_flag}"
        if [ "$post_review_target" != 000 ] || [ "${post_review_previous:-000}" != "${post_review_candidate:-000}" ]; then
          deploy_post_review_dump_matches "$app_name" "$post_review_target" || return 1
          echo "POST_REVIEW_DUMP_FLAGS app=${app_name} flags=${post_review_target}"
        fi
        if [ "$app_name" = "$PM2_APP_NAME" ] && [[ "${title_writes_candidate:-0}" != "${title_writes_previous:-0}" ]]; then
          deploy_prescription_title_writes_dump_matches "$title_writes_target_flag" || return 1
          echo "SPECIAL_PRESCRIPTION_TITLE_WRITES_PM2_DUMP_FLAG=$title_writes_target_flag"
        fi
      else
        echo "WARN_PM2_SAVE_FAILED resurrect snapshot may be stale" >&2

        if [ "$post_review_target" != 000 ] || [ "${post_review_previous:-000}" != "${post_review_candidate:-000}" ]; then return 1; fi
        if [ "$app_name" = "$PM2_APP_NAME" ] && [[ "${salary_candidate_flag:-0}" != "${salary_previous_flag:-0}" || "${title_writes_candidate:-0}" != "${title_writes_previous:-0}" ]]; then return 1; fi
        # Material reminder OFF must also survive reboot; never leave an old ON dump.
        return 1
      fi
      return 0
    fi
    sleep 1
  done
  echo "PM2 app ${app_name} did not become healthy on the selected release." >&2
  return 1
}

reload_release_processes() {
  local release_sha="$1" app_name
  # These are the only PM2 services in the ECFC release. Never use `reload all`.
  while IFS= read -r app_name; do
    reload_pm2 "${app_name}" "${release_sha}" || return 1
  done < <(deploy_release_pm2_names "${PM2_APP_NAME}")
  local post_review_target
  post_review_target="$(deploy_post_review_flags "$(deploy_current_target "$current_link")")" || return 1
  if [ "$post_review_target" != 000 ] || [ "${post_review_previous:-000}" != "${post_review_candidate:-000}" ]; then
    deploy_post_review_live_flags_match "$post_review_target" || return 1
    deploy_post_review_dump_matches "$PM2_APP_NAME" "$post_review_target" || return 1
    deploy_post_review_dump_matches instagram-sync-worker "$post_review_target" || return 1
    echo "POST_REVIEW_BOTH_WRITERS_AND_DUMP=${post_review_target}"
  fi
}

print_health_diagnostics() {
  echo "===== Health check diagnostics =====" >&2
  echo "Current release target:" >&2
  readlink -f -- "${current_link}" >&2 || true
  echo "Deployed SHA:" >&2
  cat "${current_link}/.deployed-sha" >&2 || true
  echo "PM2 application snapshots (no environment values):" >&2
  for app_name in "${PM2_APP_NAME}" instagram-sync-worker; do
    if read_pm2_snapshot "${app_name}"; then
      echo "${app_name}: status=${pm2_status}, pid=${pm2_pid}, configured_cwd=${pm2_cwd}" >&2
      echo "${app_name}: actual_cwd=$(readlink "/proc/${pm2_pid}/cwd" 2>/dev/null || echo UNKNOWN)" >&2
    else
      echo "${app_name}: unavailable" >&2
    fi
  done
  echo "Listening port:" >&2
  ss -lntp 2>/dev/null | grep "${APP_PORT}" >&2 || true
  echo "Local liveness HTTP status:" >&2
  curl --silent --output /dev/null --write-out 'HTTP=%{http_code}\n' --max-time 10 \
    "http://127.0.0.1:${APP_PORT}/api/health/live" >&2 || true
}

check_health() {
  local expected_target="$1" expected_sha="$2" health_response active_target pm2_ready
  for attempt in $(seq 1 10); do
    health_response="$(curl --fail --silent --show-error --max-time 10 "http://127.0.0.1:${APP_PORT}/api/health/live" || true)"
    active_target="$(readlink -f -- "${current_link}" 2>/dev/null || true)"
    pm2_ready=true
    while IFS= read -r app_name; do
      if ! read_pm2_snapshot "${app_name}" 2>/dev/null || ! pm2_is_current_release "${app_name}" "${expected_sha}"; then
        pm2_ready=false
        break
      fi
    done < <(deploy_release_pm2_names "${PM2_APP_NAME}")
    if [ "${active_target}" = "${expected_target}" ] &&
       printf '%s' "${health_response}" | node -e '
         let raw = "";
         process.stdin.on("data", (chunk) => { raw += chunk; });
         process.stdin.on("end", () => {
           try { process.exit(JSON.parse(raw).release === process.argv[1] ? 0 : 1); }
           catch { process.exit(1); }
         });
       ' "${expected_sha}" &&
       [ "${pm2_ready}" = true ]; then
      echo "WEB_RELEASE_SHA=${expected_sha}"
      echo "WORKER_RELEASE_SHA=${expected_sha}"
      return 0
    fi
    echo "Health attempt ${attempt}/10 did not confirm release ${expected_sha} (pm2_ready=${pm2_ready})."
    sleep 3
  done
  return 1
}

check_web_health() {
  local expected_target="$1" expected_sha="$2" health_response active_target
  for attempt in $(seq 1 10); do
    health_response="$(curl --fail --silent --show-error --max-time 10 "http://127.0.0.1:${APP_PORT}/api/health/live" || true)"
    active_target="$(readlink -f -- "${current_link}" 2>/dev/null || true)"
    if [ "${active_target}" = "${expected_target}" ] &&
       read_pm2_snapshot "${PM2_APP_NAME}" 2>/dev/null && pm2_is_current_release "${PM2_APP_NAME}" "${expected_sha}" &&
       printf '%s' "${health_response}" | node -e '
         let raw = "";
         process.stdin.on("data", (chunk) => { raw += chunk; });
         process.stdin.on("end", () => {
           try { process.exit(JSON.parse(raw).release === process.argv[1] ? 0 : 1); }
           catch { process.exit(1); }
         });
       ' "${expected_sha}"; then
      echo "WEB_RELEASE_SHA=${expected_sha}"
      return 0
    fi
    echo "Web health attempt ${attempt}/10 did not confirm release ${expected_sha}."
    sleep 3
  done
  return 1
}

verify_restored_release() {
  local target="$1" release_sha="$2"
  export NODE_ENV=production
  export DEPLOY_SHA="${release_sha}"
  export PORT="${APP_PORT}"
  if [ "${db_mode}" = full ] && [ "${legacy_instagram_worker_stopped}" = true ]; then
    reload_pm2 "${PM2_APP_NAME}" "${release_sha}" || return 1
    check_web_health "${target}" "${release_sha}"
  else
    reload_release_processes "${release_sha}" || return 1
    check_health "${target}" "${release_sha}"
  fi
}

rollback_release() {
  if [ "${packet_http_managed}" = true ]; then
    packet_http_stop || return 1
  fi
  deploy_prescription_title_floor_allows "$shared_dir" "$previous_target" || {
    echo "Automatic rollback target cannot read lyric title schedules." >&2
    return 1
  }
  if [ "${prescription_previous:-0}" != "${prescription_candidate:-0}" ]; then
    (cd "$release_dir" && NODE_ENV=production timeout 30s node scripts/special-prescription-production-preflight.mjs) || {
      echo "Prescription flag changed and the empty schedule could not be reconfirmed; automatic rollback blocked." >&2
      return 1
    }
  fi
  local previous_sha
  assert_release_valid "${previous_target}" || {
    echo "Previous release is no longer a valid rollback target: ${previous_target}" >&2
    return 1
  }
  printf '%s\n' "${DEPLOY_SHA}" > "${release_dir}/.deploy-failed" || true
  echo "Restoring previous release atomically: ${previous_target}" >&2
  previous_sha="$(tr -d '[:space:]' < "${previous_target}/.deployed-sha")"
  if deploy_rollback_if_owned \
    "${release_dir}" "${previous_target}" "${current_link}" "${releases_dir}" \
    "${previous_sha}" verify_restored_release; then
    safe_previous_release_verified=true
    return 0
  fi
  safe_previous_release_verified=false
  return 1
}

shun_column_protected_head() {
  local observed
  observed="$(timeout --foreground 25s git -C "${repo_dir}" ls-remote --exit-code origin refs/heads/main 2>/dev/null)" || return 1
  [ "$observed" = "$(printf '%s\trefs/heads/main' "${DEPLOY_SHA}")" ]
}

shun_column_snapshot() {
  local app_name stats rest started
  check_health "${previous_target}" "${previous_sha}" >/dev/null || return 1
  pm2 jlist 2>/dev/null | node -e '
    const apps = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    for (const name of process.argv.slice(1)) {
      if (apps.filter(app => app.name === name).length !== 1) process.exit(1);
    }
  ' "${PM2_APP_NAME}" instagram-sync-worker || return 1
  while IFS= read -r app_name; do
    read_pm2_snapshot "$app_name" >/dev/null && pm2_is_current_release "$app_name" "${previous_sha}" || return 1
    stats="$(cat "/proc/${pm2_pid}/stat" 2>/dev/null)" || return 1
    rest="${stats##*) }"
    started="$(awk '{ print $20 }' <<< "$rest")"
    [[ "$started" =~ ^[0-9]+$ ]] || return 1
    printf '%s:%s:%s\n' "$app_name" "$pm2_pid" "$started"
  done < <(deploy_release_pm2_names "${PM2_APP_NAME}")
}

shun_column_inspect() {
  local state
  if ! state="$(pnpm_with_timeout 30s exec tsx scripts/check-shun-escrow-column-phase.ts 2>&1)"; then
    state="$(printf '%s\n' "$state" | grep -E '^SHUN_ESCROW_COLUMN_PHASE_FAILED=[A-Z_]+$' || true)"
    printf '%s\n' "${state:-SHUN_ESCROW_COLUMN_PHASE_FAILED=METADATA_UNVERIFIED}" >&2
    return 1
  fi
  printf '%s\n' "$state" | grep -xE 'SHUN_ESCROW_COLUMN_PHASE=(SOLE_PENDING|ALREADY_APPLIED)'
}

shun_pack_dark_inspect() {
  local state
  if ! state="$(pnpm_with_timeout 30s exec tsx scripts/check-shun-pack-dark.ts 2>&1)"; then
    state="$(printf '%s\n' "$state" | grep -E '^SHUN_PACK_DARK_FAILED=[A-Z_]+$' || true)"
    printf '%s\n' "${state:-SHUN_PACK_DARK_FAILED=METADATA_UNVERIFIED}" >&2
    return 1
  fi
  printf '%s\n' "$state" | grep -xE 'SHUN_PACK_DARK=(SOLE_REVIEWED_B_PENDING|ALL_REVIEWED_B_APPLIED)'
}

shun_column_migrate() {
  # The reviewed SQL sets the shorter same-session MySQL MDL deadline.
  node scripts/run-shun-column-prisma-group.mjs 60000 "${PNPM_CMD[@]}" \
    "--config.store-dir=${pnpm_store_dir}" prisma migrate deploy
}

run_database_deployment_phase

if [ "${db_mode}" = shun-column-only ]; then
  cd "${APP_DIR}"
  remove_release "${release_dir}" || die "Unable to clean schema-only temporary worktree."
  release_dir=""
  packet_http_start "$previous_sha" || die "Schema-only deployment succeeded; packet runtime requires recovery."
  deployment_succeeded=true
  exit 0
fi

log_step "7/8" "Atomically switch current and reload PM2"
if [ "${db_mode}" = full ]; then assert_instagram_maintenance_drain_live; fi
if [ "${shun_pack_dark}" = true ]; then
  [ "$(deploy_run_dark_pack_preflight shun_column_protected_head shun_pack_dark_inspect)" = ALL_REVIEWED_B_APPLIED ] \
    || die "Dark release cannot attest the final installed migrations."
  deploy_issue_dark_pack_servicing "${release_dir}" "${DEPLOY_SHA}" \
    || die "Dark release servicing certificate could not be issued; no release switch attempted."
  echo "SHUN_PACK_EXISTING_RECORDS=ATTESTED"
elif [ "${shun_pack_normal}" = true ]; then
  # Standard schema/migration checks above are unchanged. The focused check
  # validates the installed transaction tables before issuing the same runtime
  # certificate that the already active release uses.
  if ! pnpm_with_timeout 30s exec node scripts/check-shun-reviewed-schema.mjs 2>&1 |
    grep -qx 'SHUN_PACK_REVIEWED_SCHEMA_READONLY=VERIFIED'; then
    die "The installed Shun transaction structure is not compatible with the candidate."
  fi
  deploy_issue_dark_pack_servicing "${release_dir}" "${DEPLOY_SHA}" \
    || die "The candidate could not inherit the Shun servicing certificate."
  deploy_publish_shun_release_pair "${APP_DIR}" "${previous_target}" "${release_dir}" "${previous_sha}" "${DEPLOY_SHA}" \
    || die "The compatible Shun release pair could not be published."
  echo "SHUN_PACK_LISTING=PRESERVED"
fi
if [ "$salary_explicit_approval" = 1 ]; then
  check_health "$previous_target" "$previous_sha" || die "Previous Web/Worker eligibility writers are not verified."
  read_pm2_snapshot "$PM2_APP_NAME" && deploy_frame_salary_web_proc_matches "$pm2_pid" 0 allow-absent \
    || die "Previous Web creator salary flag is not verified OFF."
  [ "$(readlink -f "$previous_target/.env")" = "$shared_env_real" ] &&
    [[ ! -e "$previous_target/.env.local" && ! -e "$previous_target/.env.production" && ! -e "$previous_target/.env.production.local" ]] \
    || die "Previous Web env is not the verified shared configuration."
  # Revalidate actual admin v1, the covered week and recent managed cron just before the switch.
  # Use the exact still-live OFF release; the preflight only reads.
  ( cd "$previous_target" && NODE_ENV=production timeout 35s node --import tsx scripts/frame-salary-baseline.ts scheduler-preview 2026-12-21 "$previous_sha" 1 ) \
    || die "Fresh first creator salary policy/cron proof failed; no runtime switch attempted."
  echo "FIRST_CREATOR_SALARY_PREFLIGHT=PASS"
fi
if [ "$prescription_previous" != "$prescription_candidate" ]; then
  (cd "$release_dir" && NODE_ENV=production timeout 30s node scripts/special-prescription-production-preflight.mjs) ||
    die "Special prescription migration/empty-schedule proof failed; no runtime switch attempted."
  echo "SPECIAL_PRESCRIPTION_FLAG_PREFLIGHT=PASS"
fi
if [ "$title_writes_previous" = 0 ] && [ "$title_writes_candidate" = 1 ]; then
  read_pm2_snapshot "$PM2_APP_NAME" && deploy_prescription_title_writes_proc_matches "$pm2_pid" 0 ||
    die "Live title writes are not verified OFF."
  echo "SPECIAL_PRESCRIPTION_TITLE_WRITES_PREVIOUS_WEB_FLAG=0"
  deploy_prescription_title_writes_dump_matches 0 ||
    die "The previous Web reboot snapshot does not verify title writes OFF."
  echo "SPECIAL_PRESCRIPTION_TITLE_WRITES_PREVIOUS_PM2_DUMP_FLAG=0"
  # Existing health verification here checks SHA and both live PM2 processes.
  # The Web process was started by the previous reader build, with explicit OFF.
  check_health "$previous_target" "$previous_sha" ||
    die "Compatible live reader is not healthy; no lyric title writes enabled."
  deploy_prescription_title_floor_install "$shared_dir" "$previous_target" ||
    die "Unable to establish a persistent compatible rollback floor."
  echo "SPECIAL_PRESCRIPTION_TITLE_READER_FLOOR=LYRIC_TITLE_READER_V1"
fi
atomic_switch "${release_dir}"
release_switched=true
if [ "${db_mode}" = full ]; then
  reload_pm2 "${PM2_APP_NAME}" "${DEPLOY_SHA}" || {
    print_health_diagnostics
    rollback_release || die "Web PM2 reload failed and automatic rollback also failed."
    die "Web PM2 reload failed; previous release was restored."
  }
elif ! reload_release_processes "${DEPLOY_SHA}"; then
  print_health_diagnostics
  rollback_release || die "PM2 reload failed and automatic rollback also failed."
  die "PM2 reload failed; previous release was restored."
fi

log_step "8/8" "Verify health and retain rollback releases"
if [ "${db_mode}" = full ]; then
  health_check_function=check_web_health
else
  health_check_function=check_health
fi
if ! "${health_check_function}" "${release_dir}" "${DEPLOY_SHA}"; then
  print_health_diagnostics
  rollback_release || die "Health check failed and automatic rollback also failed."
  die "Health check failed; previous release was restored."
fi
if [ "${db_mode}" = full ]; then assert_instagram_maintenance_drain_live; fi
if ! ss -ltn 2>/dev/null | grep -Eq "[[:space:]](127\.0\.0\.1|\[::1\]):${APP_PORT}[[:space:]]"; then
  print_health_diagnostics
  rollback_release || die "Local binding check failed and automatic rollback also failed."
  die "Application is not bound to localhost behind Nginx; previous release was restored."
fi

log_step "9/9" "Record the deployed SHA after health verification"
deployed_sha_tmp="${release_dir}/.deployed-sha.tmp"
if ! {
  printf '%s\n' "${DEPLOY_SHA}" > "${deployed_sha_tmp}"
  mv -Tf -- "${deployed_sha_tmp}" "${release_dir}/.deployed-sha"
  test -s "${release_dir}/.deployed-sha"
}; then
  print_health_diagnostics
  rollback_release || die "Unable to record the deployed SHA and automatic rollback also failed."
  die "Unable to record the deployed SHA; previous release was restored."
fi

rm -f -- "${release_dir}/.deploy-in-progress"

previous_metadata="${shared_dir}/previous-release"
previous_metadata_tmp="${shared_dir}/.previous-release-${release_id}.tmp"
printf '%s\n' "${previous_target}" > "${previous_metadata_tmp}"
mv -Tf -- "${previous_metadata_tmp}" "${previous_metadata}"
rollback_target="${previous_target}"

kept_successful=0
while IFS= read -r release_entry; do
  release_path="${release_entry#* }"
  [ -n "${release_path}" ] || continue
  case "${release_path}" in
    "${releases_dir}/"*) ;;
    *) continue ;;
  esac
  [ "${release_path}" = "${release_dir}" ] && continue
  [ "${release_path}" = "${previous_target}" ] && continue
  if release_is_referenced_by_pm2 "${release_path}"; then
    echo "Keeping release referenced by a live PM2 process: ${release_path}"
    continue
  else
    pm2_reference_status=$?
    if [ "${pm2_reference_status}" -ne 1 ]; then
      echo "Keeping release because PM2 references could not be verified: ${release_path}"
      continue
    fi
  fi
  [ -f "${release_path}/.deploy-failed" ] && continue
  [ -s "${release_path}/.deployed-sha" ] || continue
  kept_successful=$((kept_successful + 1))
  if [ "${kept_successful}" -gt 3 ]; then
    echo "Removing old successful release: ${release_path}"
    remove_release "${release_path}" || true
  fi
done < <(find "${releases_dir}" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -nr)
prune_worktrees

if [ "${db_mode}" = full ]; then
  if ! release_instagram_maintenance_drain; then
    rollback_release || die "Maintenance release failed and automatic rollback also failed. The persistent hold remains active."
    die "Maintenance hold was not safely released; previous release was restored and the Worker remains stopped."
  fi
  if ! reload_pm2 instagram-sync-worker "${DEPLOY_SHA}"; then
    print_health_diagnostics
    rollback_release || die "Worker start failed and automatic rollback also failed."
    die "Worker did not start on the candidate release; previous release was restored."
  fi
  legacy_instagram_worker_stopped=false
  legacy_instagram_worker_was_running=false
  if ! check_health "${release_dir}" "${DEPLOY_SHA}"; then
    print_health_diagnostics
    rollback_release || die "Worker health failed and automatic rollback also failed."
    die "Worker health failed; previous release was restored."
  fi
fi

if [ "${packet_http_managed}" = true ]; then
  if ! packet_http_start "${DEPLOY_SHA}"; then
    rollback_release || die "Packet listener failed and automatic rollback also failed."
    die "Packet listener failed its release verification; previous release restored."
  fi
fi

echo "Current release: $(readlink -f -- "${current_link}")"
echo "Previous release: ${previous_target}"
echo "Deployment health check passed for ${DEPLOY_SHA}."
deployment_succeeded=true
