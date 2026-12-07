#!/usr/bin/env bash
set -Eeuo pipefail
# Explicit post-deploy installation. Existing unrelated cron entries are preserved.
app_dir="${1:-/home/apps/easonfansclub}"
[[ "$app_dir" == '/home/apps/easonfansclub' ]] || { echo 'Unexpected application path' >&2; exit 2; }
[[ -L "$app_dir/current" && -s "$app_dir/current/scripts/run-frame-market-jobs.mjs" ]] || { echo 'Deploy this feature before installing its job' >&2; exit 2; }
node_bin="$(command -v node)"
[[ "$node_bin" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Node executable must be an absolute safe path' >&2; exit 2; }
command -v crontab >/dev/null
command -v flock >/dev/null
exec 9>"$app_dir/shared/frame-market-cron-install.lock"
flock -x 9
snapshot="$(mktemp)"
next="$(mktemp)"
trap 'rm -f -- "$snapshot" "$next"' EXIT
chmod 600 "$snapshot" "$next"
if ! crontab -l > "$snapshot" 2>/dev/null; then
  # Never replace a crontab when listing failed for a reason other than no crontab.
  crontab -l >/dev/null 2>"$next" || true
  grep -qi 'no crontab' "$next" || { echo 'Unable to read existing crontab safely' >&2; exit 1; }
  : > "$snapshot"
fi
awk '/^# BEGIN ECFC FRAME MARKET$/{managed=1;next}/^# END ECFC FRAME MARKET$/{managed=0;next}!managed{print}' "$snapshot" > "$next"
cat >> "$next" <<CRON
# BEGIN ECFC FRAME MARKET
# Every ten minutes includes Monday 00:10 Asia/Shanghai; DB due-period checks prevent early settlement and catch up outages.
*/10 * * * * cd /home/apps/easonfansclub/current && /usr/bin/flock -n /home/apps/easonfansclub/shared/frame-market-jobs.lock $node_bin scripts/run-frame-market-jobs.mjs >> /home/apps/easonfansclub/shared/frame-market-jobs.log 2>&1
# END ECFC FRAME MARKET
CRON
crontab "$next"
echo 'FRAME_MARKET_CRON=INSTALLED'
