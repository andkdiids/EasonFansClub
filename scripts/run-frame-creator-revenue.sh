#!/usr/bin/env sh
set -eu
# Production cron uses CRON_TZ=Asia/Shanghai. Run at 00:10 each Monday;
# an additional periodic invocation is safe and catches up missed completed periods.
: "${DAILY_JOB_SECRET:?DAILY_JOB_SECRET is required}"
JOB_URL="${FRAME_REVENUE_JOB_URL:-http://127.0.0.1:${PORT:-3000}/api/internal/daily-jobs/frame-creator-revenue}"
curl --fail --silent --show-error --connect-timeout 3 --max-time 180 --request POST --header "x-daily-job-secret: ${DAILY_JOB_SECRET}" --header 'content-type: application/json' --data '{}' "$JOB_URL"
