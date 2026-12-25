#!/usr/bin/env bash
set -euo pipefail
source scripts/deploy-safety.sh
packet_http_managed=false
packet_http_stopped=false
current_link=/synthetic/current
state=active
good=1
clean=1
mock_listeners=""
marker_override=""
old_web_good=1
cgroup=""
start_count=0
expected="$(printf 'a%.0s' {1..40})"
sudo() {
  [[ "$1 $2" = '-n systemctl' && "$4" = ecfc-packet-http.service ]] || return 1
  case "$3" in
    stop) state=inactive;;
    start) state=active; start_count=$((start_count+1));;
    *) return 1;;
  esac
}
systemctl(){
  case "$1" in
    show)
      case "$3 $4" in
        '-p MainPID') if [ "$state" = active ]; then echo 12345; else echo 0; fi;;
        '-p ActiveState') echo "$state";;
        '-p ControlGroup') echo "$cgroup";;
        '-p ExecMainCode') if [ "$state" = failed ] || [ "$clean" = 1 ]; then echo 1;else echo 2;fi;;
        '-p ExecMainStatus') if [ "$state" = failed ]; then echo 1;elif [ "$clean" = 1 ]; then echo 0;else echo 9;fi;;
        '-p Result') if [ "$state" = failed ];then echo exit-code;elif [ "$clean" = 1 ];then echo success;else echo timeout;fi;;
        *) return 1;;
      esac;;
    is-active) [ "$state" = active ];;
    is-enabled) return 0;;
    *) return 1;;
  esac
}
readlink(){ printf '%s\n' /synthetic/release; }
cat(){ if [ "$2" = "$current_link/.deployed-sha" ]; then printf '%s\n' "${marker_override:-$expected}"; else command cat "$@"; fi; }
ss(){ printf '%s' "$mock_listeners"; }
curl(){
  if [[ "$*" == *"/api/health/live"* ]]; then
    if [ "$old_web_good" = 1 ]; then printf '{"ok":true,"service":"eason-fans-club","release":"%s"}' "$expected"; else printf '{"ok":true,"service":"eason-fans-club","release":"wrong"}'; fi
    return
  fi
  if [ "$good" = 1 ]; then printf '{"ok":true,"service":"redemption-packet-http","release":"%s"}' "$expected"; else printf '{"ok":true,"service":"redemption-packet-http","release":"wrong"}'; fi
}
sleep(){ :; }
packet_http_start "$expected"
[ "$state" = active ] && [ "$packet_http_managed" = false ]
packet_http_stop
[ "$state" = inactive ] && [ "$packet_http_stopped" = true ]
packet_http_start "$expected"
[ "$state" = active ] && [ "$packet_http_stopped" = false ]
packet_http_stop
good=0
if packet_http_start "$expected"; then exit 1; fi
[ "$state" = inactive ] && [ "$packet_http_stopped" = true ]
good=1
packet_http_start "$expected"
[ "$state" = active ] && [ "$packet_http_stopped" = false ]
clean=0
if packet_http_stop;then echo "accepted an unclean stop" >&2;exit 1;fi
[ "$packet_http_stopped" = false ]
# The exact incident was failed/exit-code/1, fully stopped, unchanged old release.
state=failed
before=$start_count
mock_listeners=occupied
if packet_http_recover_failed_initial_stop "$expected" /synthetic/release 3000; then exit 1; fi
mock_listeners=""
cgroup=/some/live/cgroup
if packet_http_recover_failed_initial_stop "$expected" /synthetic/release 3000; then exit 1; fi
cgroup=""
marker_override=wrong
if packet_http_recover_failed_initial_stop "$expected" /synthetic/release 3000; then exit 1; fi
marker_override=""
old_web_good=0
if packet_http_recover_failed_initial_stop "$expected" /synthetic/release 3000; then exit 1; fi
old_web_good=1
if packet_http_recover_failed_initial_stop "$expected" /different/release 3000; then exit 1; fi
[ "$start_count" = "$before" ]
packet_http_recover_failed_initial_stop "$expected" /synthetic/release 3000
[ "$state" = active ] && [ "$start_count" = "$((before+1))" ]
[ "$packet_http_stopped" = false ] # Never misstate the failed drain as successful.
if packet_http_recover_failed_initial_stop "$expected" /synthetic/release 3000; then exit 1; fi
# A release-control-only merge must never auto-trigger a full DB deployment.
grep -Fq -- "- 'scripts/deploy-production-git.sh'" .github/workflows/deploy.yml || exit 1
grep -Fq -- "- 'scripts/deploy-safety.sh'" .github/workflows/deploy.yml || exit 1
echo "packet deployment transition and verified rollback helper PASS"
