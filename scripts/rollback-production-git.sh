#!/usr/bin/env bash
set -Eeuo pipefail

if ! declare -F deploy_atomic_switch >/dev/null 2>&1; then
  script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  source "${script_dir}/deploy-safety.sh"
fi

if [ "$#" -lt 6 ] || [ "$#" -gt 7 ]; then
  echo "Usage: $0 APP_DIR EXPECTED_CANDIDATE_SHA EXPECTED_CANDIDATE_RELEASE|current PM2_APP_NAME GITHUB_REPOSITORY APP_PORT [EXPECTED_ROLLBACK_SHA]" >&2
  exit 2
fi

APP_DIR="$1"
EXPECTED_SHA="$2"
EXPECTED_CANDIDATE_RELEASE="$3"
PM2_APP_NAME="$4"
GITHUB_REPOSITORY="$5"
APP_PORT="$6"
EXPECTED_ROLLBACK_SHA="${7:-}"
releases_dir="${APP_DIR}/releases"
current_link="${APP_DIR}/current"
shared_dir="${APP_DIR}/shared"

die() { echo "ERROR: $*" >&2; exit 1; }

[ "$APP_DIR" = "/home/apps/easonfansclub" ] || die "Unexpected production application directory."
[[ "$EXPECTED_SHA" =~ ^[0-9a-f]{40}$ ]] || die "Expected candidate SHA is invalid."
if [ "$EXPECTED_CANDIDATE_RELEASE" != current ]; then
  case "$EXPECTED_CANDIDATE_RELEASE" in
    "${releases_dir}/"*) ;;
    *) die "Expected candidate release is outside the release root." ;;
  esac
fi
if [ -n "$EXPECTED_ROLLBACK_SHA" ]; then
  [[ "$EXPECTED_ROLLBACK_SHA" =~ ^[0-9a-f]{40}$ ]] || die "Expected rollback SHA is invalid."
fi
[ "$PM2_APP_NAME" = "easonfansclub" ] || die "Unexpected primary PM2 application name."
[[ "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "Repository identifier is invalid."
[[ "$APP_PORT" =~ ^[0-9]+$ ]] || die "Application port is invalid."
command -v pm2 >/dev/null 2>&1 || die "PM2 is unavailable."
command -v git >/dev/null 2>&1 || die "Git is unavailable."
command -v curl >/dev/null 2>&1 || die "curl is unavailable."
command -v flock >/dev/null 2>&1 || die "flock is unavailable."
[ -L "$current_link" ] || die "Production current is not a symlink."

test -f "${APP_DIR}/.deploy.lock" || die "Deployment lock file is missing."
exec 9<>"${APP_DIR}/.deploy.lock"
flock -w 360 9 || die "Timed out waiting for the deployment lock."

active_target="$(deploy_current_target "$current_link")"
deploy_is_release_child "$active_target" "$releases_dir" || die "Current target is not a valid release child."
if [ "$EXPECTED_CANDIDATE_RELEASE" = current ]; then
  expected_candidate_target="$active_target"
else
  expected_candidate_target="$(deploy_normalize_path "$EXPECTED_CANDIDATE_RELEASE")"
fi
if [ "$active_target" != "$expected_candidate_target" ]; then
  active_sha=""
  if [ -s "${active_target}/.deployed-sha" ]; then
    active_sha="$(tr -d '[:space:]' < "${active_target}/.deployed-sha")"
  fi
  if [ -z "$active_sha" ] && [ -e "${active_target}/.git" ]; then
    active_sha="$(git -C "$active_target" rev-parse HEAD 2>/dev/null || true)"
  fi
  echo "ROLLBACK_RESULT=SKIPPED_CURRENT_CHANGED"
  echo "ROLLBACK_VERIFIED_SHA=${active_sha:-UNKNOWN}"
  exit 0
fi
if [ "$EXPECTED_CANDIDATE_RELEASE" != current ]; then
  deploy_is_release_child "$EXPECTED_CANDIDATE_RELEASE" "$releases_dir" || die "Expected candidate release is invalid."
fi
origin_url="$(git -C "$active_target" remote get-url origin 2>/dev/null || true)"
[ -n "$origin_url" ] || die "Current release has no verifiable Git origin."
[[ "$origin_url" != https://*:*@* ]] || die "Refusing a Git origin with embedded credentials."
case "$origin_url" in
  "git@github.com:${GITHUB_REPOSITORY}.git"|"https://github.com/${GITHUB_REPOSITORY}.git"|"https://github.com/${GITHUB_REPOSITORY}") ;;
  *) die "Current release origin does not match the workflow repository." ;;
esac
active_sha=""
if [ -s "${active_target}/.deployed-sha" ]; then
  active_sha="$(tr -d '[:space:]' < "${active_target}/.deployed-sha")"
fi
if [ -z "$active_sha" ] && [ -e "${active_target}/.git" ]; then
  active_sha="$(git -C "$active_target" rev-parse HEAD 2>/dev/null || true)"
fi
if [ "$active_sha" != "$EXPECTED_SHA" ]; then
  echo "ROLLBACK_RESULT=SKIPPED_CURRENT_SHA_CHANGED"
  echo "ROLLBACK_VERIFIED_SHA=${active_sha:-UNKNOWN}"
  exit 0
fi

rollback_record="${active_target}/.rollback-target"
[ -s "${rollback_record}" ] || die "Candidate has no deployment-specific rollback record."
mapfile -t rollback_record_lines < "${rollback_record}"
[ "${#rollback_record_lines[@]}" -eq 2 ] || die "Candidate rollback record is malformed."
rollback_target="${rollback_record_lines[0]}"
rollback_sha="${rollback_record_lines[1]}"
deploy_is_release_child "$rollback_target" "$releases_dir" || die "Recorded rollback target is invalid."
[ -s "${rollback_target}/.deployed-sha" ] || die "Rollback target has no deployed SHA marker."
recorded_rollback_sha="$(tr -d '[:space:]' < "${rollback_target}/.deployed-sha")"
[[ "$rollback_sha" =~ ^[0-9a-f]{40}$ ]] || die "Rollback SHA marker is invalid."
[ "$recorded_rollback_sha" = "$rollback_sha" ] || die "Candidate rollback record does not match the rollback release SHA."
if [ -n "$EXPECTED_ROLLBACK_SHA" ] && [ "$rollback_sha" != "$EXPECTED_ROLLBACK_SHA" ]; then
  die "Recorded rollback target does not match the requested rollback SHA."
fi

deploy_shun_release_floor_allows "${APP_DIR}" compatible "$rollback_sha" \
  || die "Rollback target refused by the Shun rollback floor."

prescription_active="$(deploy_special_prescription_web_flag "$active_target")" || die "Active Web prescription flag is indeterminate."
prescription_restore="$(deploy_special_prescription_web_flag "$rollback_target")" || die "Rollback Web prescription flag is indeterminate."
[ "$prescription_active" = "$prescription_restore" ] ||
  die "Rollback cannot cross the prescription runtime flag; use a reviewed release with empty schedule proof."

deploy_prescription_title_floor_allows "${APP_DIR}/shared" "$rollback_target" ||
  die "Rollback target cannot read lyric title schedules."
title_writes_failed="$(deploy_prescription_title_writes_flag "$active_target")" ||
  die "Failed release title write flag is indeterminate."
title_writes_restore="$(deploy_prescription_title_writes_flag "$rollback_target")" ||
  die "Rollback title write flag is indeterminate."

# The external health fallback intentionally reloads only Web. It cannot
# cross a flag shared by two Post writers; use a reviewed paired release to
# disable recording instead of leaving the video worker on the old state.
post_review_failed="$(deploy_post_review_flags "$active_target")" || die "Active post review flags are indeterminate."
post_review_restore="$(deploy_post_review_flags "$rollback_target")" || die "Rollback post review flags are indeterminate."
[[ "$post_review_failed" =~ ^(000|100|110)$ && "$post_review_restore" =~ ^(000|100|110)$ ]] || die "Unsupported post review runtime stage; use its reviewed paired rollback."
[ "$post_review_failed" = "$post_review_restore" ] ||
  die "POST_REVIEW_RECORD_ROLLBACK_REQUIRES_BOTH_WRITERS: deploy a reviewed aggregate-off/record-only or record-off release through the official paired CAS path."
if [ "$post_review_restore" != 000 ]; then
  deploy_post_review_live_flags_match "$post_review_restore" || die "Post review writer flags do not agree before Web-only rollback."
fi

# The external rollback reloads only Web; explicitly restore its chosen artifact
# value (an older artifact without the flag is OFF), not inherited PM2 state.
material_restore="$(deploy_material_reminder_flag "$rollback_target" "$PM2_APP_NAME")" || die "Rollback material reminder flag is indeterminate."
deploy_material_reminder_flag "$rollback_target" instagram-sync-worker >/dev/null || die "Rollback Worker material reminder must remain OFF."
topic_restore="$(deploy_topic_suggestion_flag "$rollback_target" "$PM2_APP_NAME")" || die "Rollback topic suggestion flag is indeterminate."
deploy_topic_suggestion_flag "$rollback_target" instagram-sync-worker >/dev/null || die "Rollback Worker topic suggestion must remain OFF."
salary_force_off=false
salary_failed_flag="$(deploy_frame_salary_web_flag "$active_target")" || die "Failed Web creator salary flag is indeterminate."
salary_target_flag="$(deploy_frame_salary_web_flag "$rollback_target")" || die "Target Web creator salary flag is indeterminate."
if [[ "$salary_failed_flag" == 1 && "$salary_target_flag" == 0 ]]; then salary_force_off=true; fi

pm2_app_snapshot() {
  local app_name="$1" raw
  raw="$(pm2 jlist)" || return 1
  printf '%s' "$raw" | node -e '
    let raw = "";
    process.stdin.on("data", chunk => raw += chunk);
    process.stdin.on("end", () => {
      try {
        const app = JSON.parse(raw).find(entry => entry.name === process.argv[1]);
        if (!app) process.exit(1);
        const env = app.pm2_env || {};
        process.stdout.write(JSON.stringify({
          status: env.status || "",
          pid: Number(app.pid || env.pid || 0),
          cwd: env.pm_cwd || "",
          script: env.pm_exec_path || "",
          args: Array.isArray(env.args) ? env.args.join(" ") : String(env.args || ""),
          deploySha: env.DEPLOY_SHA || ""
        }));
      } catch { process.exit(2); }
    });
  ' "$app_name"
}

verify_pm2_app() {
  local app_name="$1" snapshot status pid cwd script args deploy_sha process_cwd
  snapshot="$(pm2_app_snapshot "$app_name")" || return 1
  status="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).status)' "$snapshot")"
  pid="$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1]).pid))' "$snapshot")"
  cwd="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).cwd)' "$snapshot")"
  script="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).script)' "$snapshot")"
  args="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).args)' "$snapshot")"
  deploy_sha="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).deploySha)' "$snapshot")"
  [ "$status" = online ] && [ "$pid" -gt 0 ] && [ "$cwd" = "$current_link" ] && [ "$deploy_sha" = "$rollback_sha" ] || return 1
  process_cwd="$(readlink "/proc/${pid}/cwd" 2>/dev/null || true)"
  process_cwd="${process_cwd% (deleted)}"
  [ "$(deploy_normalize_path "$process_cwd")" = "$rollback_target" ] || return 1
  if [ "$app_name" = "$PM2_APP_NAME" ] && deploy_prescription_title_reader_present "$rollback_target"; then
    deploy_prescription_title_writes_proc_matches "$pid" "$title_writes_restore" || return 1
  fi
  if [ "$app_name" = "$PM2_APP_NAME" ]; then
    deploy_material_reminder_proc_matches "$pid" "$material_restore" || return 1
    deploy_topic_suggestion_proc_matches "$pid" "$topic_restore" || return 1
  fi
  if [ "$app_name" = "$PM2_APP_NAME" ] && [ "$salary_force_off" = true ]; then
    deploy_frame_salary_web_proc_matches "$pid" 0 || return 1
  fi
  if [ "$app_name" = "$PM2_APP_NAME" ] && [ "$post_review_restore" != 000 ]; then
    deploy_post_review_proc_matches "$pid" "$post_review_restore" || return 1
  fi
  case "$app_name" in
    "$PM2_APP_NAME")
      case "$script" in npm|*/npm|npm.cmd|*/npm.cmd) ;; *) return 1 ;; esac
      [ "$args" = "run start" ]
      ;;
    instagram-sync-worker)
      case "$script" in */node_modules/tsx/dist/cli.mjs|node_modules/tsx/dist/cli.mjs) ;; *) return 1 ;; esac
      [ "$args" = "scripts/instagram-sync-worker.ts" ]
      ;;
    *) return 1 ;;
  esac
}

reload_named_app() {
  local app_name="$1" attempt
  [ "$app_name" = "$PM2_APP_NAME" ] || {
    echo "Refusing to reload ${app_name}; only the web process is eligible for automatic rollback." >&2
    return 78
  }
  export NODE_ENV=production DEPLOY_SHA="$rollback_sha" PORT="${APP_PORT:-3000}"
  cd "$current_link"
  [ -s .env ] || return 1
  # Rebuild the same selected Web application definition to override inherited
  # material reminder state. Preserve existing salary-off semantics separately.
  local config_file reload_result=0
  config_file="$(mktemp "$rollback_target/.pm2-web-restore.XXXXXX.json")" || return 1
  if ! node - "$config_file" "$rollback_sha" "${APP_PORT:-3000}" "$salary_force_off" <<'NODE'
const fs = require('node:fs');
try {
  const [output, sha, port, salaryForceOff] = process.argv.slice(2);
  if (!['true', 'false'].includes(salaryForceOff)) throw Error();
  const apps = require('./ecosystem.config.js').apps.filter(a => a.name === 'easonfansclub');
  if (apps.length !== 1) throw Error();
  const app = apps[0];
  const configured = app.env?.MATERIAL_REDEMPTION_POPUP_ENABLED;
  const materialReminder = configured === undefined ? '0' : configured;
  if (!['0', '1'].includes(materialReminder)) throw Error();
  const topicConfigured = app.env?.TOPIC_SUGGESTION_ENABLED;
  const topicSuggestion = topicConfigured === undefined ? '0' : topicConfigured;
  if (!['0', '1'].includes(topicSuggestion)) throw Error();
  const DATABASE_URL = require('dotenv').parse(fs.readFileSync('.env')).DATABASE_URL;
  if (!DATABASE_URL || new URL(DATABASE_URL).protocol !== 'mysql:') throw Error();
  fs.writeFileSync(output, JSON.stringify({ apps: [{ ...app, env: { ...app.env, NODE_ENV: 'production', PORT: port,
    DEPLOY_SHA: sha, DATABASE_URL, MATERIAL_REDEMPTION_POPUP_ENABLED: materialReminder, TOPIC_SUGGESTION_ENABLED: topicSuggestion,
    ...(salaryForceOff === 'true' ? { FRAME_CREATOR_WEEKLY_SALARY_V2: '0' } : {}) } }] }), { mode: 0o600 });
} catch { process.exit(1); }
NODE
  then rm -f -- "$config_file"; return 1; fi
  deploy_run_pm2_reload "$app_name" 2m pm2 reload "$config_file" --only "$app_name" --update-env || reload_result=$?
  rm -f -- "$config_file" || return 1
  [ "$reload_result" -eq 0 ] || return "$reload_result"
  for attempt in $(seq 1 30); do
    if verify_pm2_app "$app_name"; then return 0; fi
    sleep 1
  done
  return 1
}

verify_local_health() {
  local attempt response
  for attempt in $(seq 1 10); do
    response="$(curl --fail --silent --show-error --max-time 10 "http://127.0.0.1:${APP_PORT:-3000}/api/health/live" || true)"
    if printf '%s' "$response" | node -e '
      let raw = "";
      process.stdin.on("data", chunk => raw += chunk);
      process.stdin.on("end", () => {
        try { process.exit(JSON.parse(raw).release === process.argv[1] ? 0 : 1); }
        catch { process.exit(1); }
      });
    ' "$rollback_sha" &&
       [ "$(deploy_current_target "$current_link")" = "$rollback_target" ] &&
       verify_pm2_app "$PM2_APP_NAME"; then
      return 0
    fi
    sleep 3
  done
  return 1
}

packet_http_managed=false
packet_http_stopped=false
if systemctl is-enabled --quiet ecfc-packet-http.service 2>/dev/null; then
  [ -f "$rollback_target/scripts/packet-http.ts" ] || die "Disable and drain dedicated packet routing before rollback to a pre-runtime release."
  packet_http_stop || die "Unable to drain the packet runtime before rollback."
fi

echo "Restoring prior release ${rollback_sha} after guarded health failure."
deploy_atomic_switch "$rollback_target" "$current_link" "$releases_dir" || die "Atomic rollback switch failed."
reload_named_app "$PM2_APP_NAME" || die "Primary application did not reload on the rollback release."
verify_local_health || die "Rollback release SHA or local health verification failed."
pm2 save >/dev/null 2>&1 || die "Restored material reminder reboot snapshot did not persist."
deploy_material_reminder_dump_matches "$PM2_APP_NAME" "$material_restore" ||
  die "Restored Web material reminder reboot snapshot disagrees."
echo "MATERIAL_REMINDER_ROLLBACK_WEB_FLAG=$material_restore"
deploy_topic_suggestion_dump_matches "$PM2_APP_NAME" "$topic_restore" || die "Restored Web topic suggestion reboot snapshot disagrees."
echo "TOPIC_SUGGESTION_ROLLBACK_WEB_FLAG=$topic_restore"
if [ "$salary_force_off" = true ]; then
  pm2 save >/dev/null 2>&1 || die "Web OFF is live but the PM2 reboot snapshot did not persist."
  echo "CREATOR_SALARY_WEB_FLAG=0"
fi
if [ "$title_writes_failed" != "$title_writes_restore" ]; then
  pm2 save >/dev/null 2>&1 || die "Web is restored but the title-write reboot snapshot did not persist."
  deploy_prescription_title_writes_dump_matches "$title_writes_restore" ||
    die "Restored Web reboot snapshot has an unexpected title-write flag."
  echo "SPECIAL_PRESCRIPTION_TITLE_WRITES_PM2_DUMP_FLAG=$title_writes_restore"
fi
if [ "$post_review_restore" != 000 ]; then
  deploy_post_review_live_flags_match "$post_review_restore" || die "Post review flags disagree after Web rollback."
  pm2 save >/dev/null 2>&1 || die "Post review reboot snapshot did not persist."
  deploy_post_review_dump_matches "$PM2_APP_NAME" "$post_review_restore" && deploy_post_review_dump_matches instagram-sync-worker "$post_review_restore" ||
    die "Post review reboot snapshot has unexpected writer flags."
  echo "POST_REVIEW_ROLLBACK_WRITERS_AND_DUMP=${post_review_restore}"
fi
if ! printf '%s\n' "$EXPECTED_SHA" > "${active_target}/.deploy-failed"; then
  echo "WARNING: rollback verified, but the failed-candidate marker could not be written." >&2
fi
packet_http_start "$rollback_sha" || die "Web rollback verified but isolated packet runtime requires recovery."
echo "ROLLBACK_RESULT=RESTORED"
echo "ROLLBACK_VERIFIED_SHA=${rollback_sha}"
