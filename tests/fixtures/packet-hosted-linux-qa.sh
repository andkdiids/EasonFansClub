#!/usr/bin/env bash
set -euo pipefail
[[ "${PACKET_LOAD_QA_ACK:-}" == disposable-local-database ]] || exit 78
[[ "${PACKET_LOAD_QA_DATABASE_URL:-}" =~ ^mysql://root:packet-hosted-disposable@127\.0\.0\.1:3306/redemption_packet_load_qa$ ]] || exit 78
[[ "${MOBILE_ACCESS_TOKEN_SECRET:-}" == qa-hosted-* && "${REDEMPTION_PACKET_SECRET:-}" == qa-hosted-* && "${JWT_SECRET:-}" == qa-hosted-* ]] || exit 78
case "${PACKET_LOAD_QA_ARM_ORDER:-shared-first}" in
  shared-first) arms=(baseline split) ;;
  split-first) arms=(split baseline) ;;
  *) exit 78 ;;
esac
if [[ "${PACKET_LOAD_QA_PROFILE:-}" == phase-preflight || "${PACKET_LOAD_QA_PROFILE:-}" == cpu-preflight || "${PACKET_LOAD_QA_PROFILE:-}" == app-wait-preflight ]]; then
  # One real authenticated edge topology, no packet claims.
  arms=(split)
fi
dir="$(mktemp -d)"
edge="ecfc-packet-hosted-qa-$$"
main_pid=
packet_pid=
resource_pid=
cpu_pid=
stop_cpu_sample() {
  if [[ -n "$cpu_pid" ]]; then
    kill -TERM "$cpu_pid" 2>/dev/null || true
    wait "$cpu_pid" 2>/dev/null || true
    cpu_pid=
  fi
}
stop_resource_sample() {
  if [[ -n "$resource_pid" ]]; then
    kill -TERM "$resource_pid" 2>/dev/null || true
    wait "$resource_pid" 2>/dev/null || true
    resource_pid=
  fi
}
cleanup() {
  stop_cpu_sample
  stop_resource_sample
  if [[ -n "$main_pid" ]]; then kill "$main_pid" 2>/dev/null || true; fi
  if [[ -n "$packet_pid" ]]; then kill "$packet_pid" 2>/dev/null || true; fi
  docker stop -t 2 "$edge" >/dev/null 2>&1 || true
  rm -r -- "$dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
await_http() {
  local url="$1" expected="$2"
  for ((i=0; i<40; i++)); do
    local status
    status="$(curl --silent --output /dev/null --max-time 1 --write-out '%{http_code}' "$url" || true)"
    [[ "$status" == "$expected" ]] && return 0
    sleep 0.5
  done
  return 1
}
nginx='mirror.gcr.io/library/nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce'
mounts=(--mount "type=bind,source=$PWD/deploy/nginx,target=/qa,readonly" --mount "type=bind,source=$PWD/tests/fixtures/packet-edge-nginx-hosted-qa.conf,target=/qa-test/nginx.conf,readonly")
docker run --rm --network host "${mounts[@]}" --entrypoint nginx "$nginx" -t -c /qa-test/nginx.conf
docker run --rm -d --name "$edge" --network host --cpus 1 --memory 128m "${mounts[@]}" --entrypoint nginx "$nginx" -c /qa-test/nginx.conf -g 'daemon off;'
for edge_port in 8080 8081; do
  if ! await_http "http://127.0.0.1:$edge_port/__packet_qa_edge_ready" 204; then
    docker inspect --format 'edge_status={{.State.Status}} edge_exit={{.State.ExitCode}}' "$edge" || true
    docker logs --tail 12 "$edge" || true
    exit 1
  fi
done
export REDEMPTION_PACKET_DB_ISOLATION=0 REDEMPTION_PACKET_HTTP_RUNTIME=0 PACKET_HTTP_ISOLATED_BUILD=0
export NODE_ENV=production TRUSTED_CLIENT_IP_SOURCE=nginx
result=0
phase_node=()
if [[ "${PACKET_LOAD_QA_PHASES:-0}" == 1 ]]; then
  phase_node=(--import ./tests/fixtures/packet-qa-phase-preloader.mjs)
  phase_dir="${RUNNER_TEMP:?phase checks require the isolated runner temp}/packet-qa-phase-samples"
  mkdir -p -- "$phase_dir"
fi
if [[ "${PACKET_LOAD_QA_ARM_ORDER:-shared-first}" == split-first ]]; then
  echo "Isolated QA diagnostic repeat: split-first order, unchanged traffic schedule and gates"
fi
capture_mysql_status() {
  # Exit safely on a missing binary, denied status metrics, or timeout.
  timeout 8s node tests/fixtures/packet-qa-mysql-sample.mjs snapshot >"$1" 2>/dev/null || printf '{}\n' >"$1"
}
for mode in "${arms[@]}"; do
  port=8081
  web_cap=12
  sizes=50,100,50,100
  if [[ "$mode" == split ]]; then
    port=8080
    web_cap=8
    if [[ "${PACKET_LOAD_QA_PROFILE:-representative}" == extended ]]; then sizes+=,300,500,1200,2000; fi
    DATABASE_URL="$PACKET_LOAD_QA_DATABASE_URL?connection_limit=4&pool_timeout=2" PACKET_LOAD_QA_PHASE_ROLE=packet node "${phase_node[@]}" scripts/packet-http.mjs >"$dir/packet.log" 2>&1 &
    packet_pid=$!
    if ! await_http http://127.0.0.1:3012/healthz 200; then tail -n 16 "$dir/packet.log"; exit 1; fi
  fi
  app_wait_node=()
  app_wait_dir=
  if [[ "${PACKET_LOAD_QA_APP_WAIT:-0}" == 1 && ( "$PACKET_LOAD_QA_PROFILE" == app-wait-preflight || "$PACKET_LOAD_QA_PROFILE" == matched10 ) ]]; then
    app_wait_dir="${RUNNER_TEMP:?timings require isolated runner temp}/packet-qa-phase-samples"
    mkdir -p -- "$app_wait_dir"
    app_wait_node=(--import ./tests/fixtures/packet-qa-route-wait-preloader.mjs)
  fi
  DATABASE_URL="$PACKET_LOAD_QA_DATABASE_URL?connection_limit=$web_cap&pool_timeout=2" PACKET_LOAD_QA_APP_WAIT_FILE="${app_wait_dir:+$app_wait_dir/$mode-app-wait.json}" PACKET_LOAD_QA_REAL_EDGE_PORT="$port" PACKET_LOAD_QA_PHASE_ROLE=web node "${phase_node[@]}" "${app_wait_node[@]}" node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000 >"$dir/main.log" 2>&1 &
  main_pid=$!
  if ! await_http http://127.0.0.1:3000/api/notifications/unread-count 401; then tail -n 16 "$dir/main.log"; exit 1; fi
  if ! await_http "http://127.0.0.1:$port/api/notifications/unread-count" 401; then
    docker logs --tail 12 "$edge" || true
    exit 1
  fi
  if [[ "$PACKET_LOAD_QA_PROFILE" == paired100 ]]; then
    sizes=100,100,100,100,100,100,100,100,100,100,100,100
  elif [[ "$PACKET_LOAD_QA_PROFILE" == matched10 ]]; then
    # Same fixed offered schedule on both topologies; each wave must settle all ten.
    sizes="$(node --input-type=module -e 'import { matchedWaveCount as n } from "./tests/fixtures/packet-qa-matched-window.mjs"; console.log(Array(n).fill(10).join(","))')"
  fi
  echo "::group::Packet QA $mode, web pool $web_cap + packet pool $((12-web_cap))"
  if [[ "${PACKET_LOAD_QA_MYSQL_STATUS:-0}" == 1 || "${PACKET_LOAD_QA_PHASES:-0}" == 1 ]]; then
    capture_mysql_status "$dir/mysql-$mode.before"
  fi
  if [[ "${PACKET_LOAD_QA_RESOURCES:-0}" == 1 ]]; then
    ready="$dir/resources-$mode.ready"
    ticks="$(getconf CLK_TCK 2>/dev/null || true)"
    node tests/fixtures/packet-qa-resource-sample.mjs "$mode" "$main_pid" "${packet_pid:-0}" "$ticks" "$ready" &
    resource_pid=$!
    # A missing sampler never changes the benchmark verdict.
    for ((i=0; i<40; i++)); do
      [[ -f "$ready" ]] && break
      kill -0 "$resource_pid" 2>/dev/null || break
      sleep 0.05
    done
    if [[ ! -f "$ready" ]]; then
      stop_resource_sample
      printf '{"phase":"qa-resource-arm","mode":"%s","status":"unsupported-sampler-start"}\n' "$mode"
    fi
  fi
  cpu_windows=
  if [[ "${PACKET_LOAD_QA_CPU_WINDOWS:-0}" == 1 && "$PACKET_LOAD_QA_PROFILE" == matched10 ]]; then
    cpu_dir="${RUNNER_TEMP:?CPU windows require isolated runner temp}/packet-qa-phase-samples"
    mkdir -p -- "$cpu_dir"
    cpu_windows="$cpu_dir/$mode-cpu-windows.json"
    PACKET_LOAD_QA_REAL_EDGE_PORT="$port" node tests/fixtures/packet-qa-cpu-window.mjs >"$cpu_dir/$mode-cpu-samples.jsonl" 2>/dev/null &
    cpu_pid=$!
  fi
  PACKET_LOAD_QA_CPU_WINDOW_FILE="$cpu_windows" PACKET_LOAD_QA_REAL_EDGE_PORT="$port" PACKET_LOAD_QA_SIZES="$sizes" pnpm exec tsx --test tests/redemption-packet-http-load.test.ts || {
    result=1
    stop_resource_sample
    docker logs --tail 18 "$edge" | grep '^edge_port=' || true
  }
  stop_cpu_sample
  stop_resource_sample
  if [[ -n "$app_wait_dir" ]]; then
    # Flush while the measured Next process still exists, before calculating
    # the final shell exit status. EXIT cleanup is teardown only.
    app_wait_file="$app_wait_dir/$mode-app-wait.json"
    if ! kill -USR2 "$main_pid" 2>/dev/null; then
      printf '%s\n' '{"phase":"qa-route-wait-preflight","status":"unsupported","reason":"flush-signal-failed"}'
      result=1
    else
      for ((i=0; i<40; i++)); do
        [[ -f "$app_wait_file" ]] && break
        sleep 0.05
      done
      node tests/fixtures/packet-qa-verify-route-wait.mjs "$app_wait_file" || result=1
    fi
  fi
  if [[ "${PACKET_LOAD_QA_MYSQL_STATUS:-0}" == 1 || "${PACKET_LOAD_QA_PHASES:-0}" == 1 ]]; then
    capture_mysql_status "$dir/mysql-$mode.after"
    node tests/fixtures/packet-qa-mysql-sample.mjs report "$mode" "$dir/mysql-$mode.before" "$dir/mysql-$mode.after"
  fi
  if [[ "${PACKET_LOAD_QA_PHASES:-0}" == 1 ]]; then
    # Delay output until the timed block ends. Never log URLs, cookies, SQL or payloads.
    grep '^{"phase":"qa-process-window"' "$dir/main.log" >"$phase_dir/$mode-web.jsonl" || true
    if [[ "$mode" == split ]]; then grep '^{"phase":"qa-process-window"' "$dir/packet.log" >"$phase_dir/$mode-packet.jsonl" || true; fi
    docker logs "$edge" 2>&1 | awk -v port="$port" '$1 == "edge_port=" port && ($9 == "route=forum" || $9 == "route=notifications" || ($9 == "route=packet" && $4 == "qa_wave=1")) { print }' >"$phase_dir/$mode-edge.log"
  fi
  # $limit_conn_status=REJECTED with no upstream = Nginx rejected.
  # An upstream 503 alone is not evidence of a limit_conn rejection.
  docker logs "$edge" 2>&1 | awk -v port="$port" '
    $1 == "edge_port=" port && $4 == "qa_wave=1" {
      if ($5 == "limit_conn=REJECTED" && $3 == "upstream_status=-" && $2 == "status=503") edge++
      else if ($3 == "upstream_status=503" && $2 == "status=503") runtime++
      else if ($3 == "upstream_status=200" && $2 == "status=200") forwarded++
      else other++
    }
    END { printf "packet_edge_attribution mode_port=%s edge_limit_503=%d runtime_503=%d upstream_200=%d other=%d\n", port, edge, runtime, forwarded, other }'
  echo "::endgroup::"
  kill "$main_pid" 2>/dev/null || true
  wait "$main_pid" 2>/dev/null || true
  main_pid=
  if [[ -n "$packet_pid" ]]; then
    kill "$packet_pid" 2>/dev/null || true
    wait "$packet_pid" 2>/dev/null || true
    packet_pid=
  fi
done
exit "$result"
