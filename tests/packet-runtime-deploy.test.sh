#!/usr/bin/env bash
set -euo pipefail
source scripts/deploy-safety.sh
packet_http_managed=false
packet_http_stopped=false
current_link=/synthetic/current
state=active
good=1
expected="$(printf 'a%.0s' {1..40})"
sudo() {
  [[ "$1 $2" = '-n systemctl' && "$4" = ecfc-packet-http.service ]] || return 1
  case "$3" in
    stop) state=inactive;;
    start) state=active;;
    *) return 1;;
  esac
}
systemctl(){
  case "$1" in
    show)
      case "$3 $4" in
        '-p MainPID') if [ "$state" = active ]; then echo 12345; else echo 0; fi;;
        '-p ActiveState') echo "$state";;
        *) return 1;;
      esac;;
    is-active) [ "$state" = active ];;
    *) return 1;;
  esac
}
readlink(){ printf '%s\n' /synthetic/release; }
curl(){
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
echo "packet deployment transition and verified rollback helper PASS"
