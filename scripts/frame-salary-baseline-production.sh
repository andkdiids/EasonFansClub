#!/usr/bin/env bash
# Appended to the reviewed deploy-safety.sh by the protected workflow.
set -Eeuo pipefail
sha="${1:-}"
mode="${2:-}"
week="${3:-}"
version="${4:-}"
[[ $# == 4 && "$sha" =~ ^[0-9a-f]{40}$ ]] || exit 2
if [[ "$mode" == preview ]]; then
  [[ "$week" == '-' && "$version" == '-' ]] || exit 2
else
  [[ "$week" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}$ ]] || exit 2
  if [[ "$mode" == scheduler-preview ]]; then
    [[ "$version" =~ ^[1-9][0-9]{0,8}$ ]] || exit 2
  else
    [[ "$mode" == apply && "$version" == '-' ]] || exit 2
  fi
fi

app_dir=/home/apps/easonfansclub
[[ -f "$app_dir/.deploy.lock" ]] || exit 2
exec 9<>"$app_dir/.deploy.lock"
flock -n 9 || { echo 'FRAME_SALARY_DEPLOY_LOCK_BUSY' >&2; exit 2; }

export NVM_DIR="${HOME}/.nvm"
if [[ -s "${NVM_DIR}/nvm.sh" ]]; then . "${NVM_DIR}/nvm.sh"; fi
release="$(deploy_require_expected_production_sha "$app_dir/current" "$app_dir/releases" "$sha")"
[[ "$(git -C "$release" rev-parse HEAD)" == "$sha" ]] || exit 2
[[ "$(readlink -f "$release/.env")" == "$(readlink -f "$app_dir/shared/.env")" && -s "$release/.env" ]] || exit 2
cd "$release"
git diff --quiet HEAD -- lib/avatar-frame-creator-salary-eligibility.ts scripts/frame-salary-baseline.ts scripts/frame-salary-baseline-flags.ts scripts/frame-salary-scheduler-preflight.ts
[[ ! -e .env.local && ! -e .env.production && ! -e .env.production.local ]] || { echo 'FRAME_SALARY_ENV_OVERRIDE_UNVERIFIED' >&2; exit 2; }

# Parse in a pipe: never print the PM2 list, which contains secrets.
pm2 jlist | node -e '
  try {
    const fs = require("node:fs");
    const [sha, release] = process.argv.slice(1);
    const list = JSON.parse(fs.readFileSync(0, "utf8"));
    const flag = "FRAME_CREATOR_WEEKLY_SALARY_V2";
    const off = value => value === undefined || value === "0";
    const inheritedOff = pid => {
      const entries = fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").filter(row => row.startsWith(flag + "="));
      return entries.length === 0 || (entries.length === 1 && entries[0] === flag + "=0");
    };
    for (const name of ["easonfansclub", "instagram-sync-worker"]) {
      const matches = list.filter(p => p.name === name);
      const p = matches[0], e = p?.pm2_env;
      if (matches.length !== 1 || e.status !== "online" || !Number.isSafeInteger(p.pid) || p.pid < 1 ||
          (e.DEPLOY_SHA ?? e.env?.DEPLOY_SHA) !== sha ||
          !off(e[flag]) || !off(e.env?.[flag]) || !inheritedOff(p.pid) ||
          fs.realpathSync(`/proc/${p.pid}/cwd`) !== release) throw new Error();
    }
  } catch { console.error("FRAME_SALARY_WRITER_OR_WORKER_FLAG_UNVERIFIED"); process.exit(1); }
' "$sha" "$release"
curl -fsS --max-time 10 http://127.0.0.1:3000/api/health/live | node -e '
  try {
    const h = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (h.ok !== true || h.release !== process.argv[1]) throw new Error();
  } catch { console.error("FRAME_SALARY_LOCAL_SHA_UNVERIFIED"); process.exit(1); }
' "$sha"
# Do not import a payout job, install cron, or update configuration here.
NODE_ENV=production node --import tsx scripts/frame-salary-baseline.ts "$mode" "$week" "$sha" "$version"
