#!/usr/bin/env bash
set -Eeuo pipefail
[[ "$#" == 3 && "$1" == /home/apps/easonfansclub && "$2" =~ ^[a-f0-9]{40}$ && "$3" =~ ^[0-9]{2,5}$ ]] || exit 2
app="$1"
expected="$2"
port="$3"
die() { echo "SHUN_PACK_ACTIVATION_BLOCKED: $*" >&2; exit 1; }
test -f "$app/.deploy.lock" || die "release lock missing"
exec 9<>"$app/.deploy.lock"
flock -n 9 || die "another release is active"
[[ -L "$app/current" ]] || die "current link missing"
release="$(readlink -f -- "$app/current")"
case "$release" in "$app"/releases/*) ;; *) die "invalid active release";; esac
[[ "$(cat -- "$release/.deployed-sha")" == "$expected" ]] || die "active SHA changed"
[[ "$(cat -- "$release/scripts/shun-escrow-compat.version")" == shun-escrow-v1 ]] || die "incompatible release"
curl --fail --silent --show-error --max-time 10 "http://127.0.0.1:$port/api/health/live" \
  | node -e 'const x=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(x.release!==process.argv[1]) process.exit(1)' "$expected" \
  || die "local web SHA mismatch"
pm2 jlist | node -e '
  const fs=require("node:fs");
  const release=process.argv[1];
  const entries=JSON.parse(fs.readFileSync(0,"utf8"));
  for(const name of ["easonfansclub","instagram-sync-worker"]) {
    const matches=entries.filter(p=>p.name===name);
    if(!matches.length || matches.some(p=>p.pm2_env?.status!=="online" || !p.pid
      || fs.realpathSync(p.pm2_env.pm_cwd)!==release
      || fs.readlinkSync("/proc/"+p.pid+"/cwd")!==release)) process.exit(1);
  }
' "$release" || die "Web or Worker process mismatch"
floor="$app/shared/.shun-escrow-floor"
if [[ -e "$floor" || -L "$floor" ]]; then
  [[ ! -L "$floor" && "$(cat -- "$floor")" == shun-escrow-v1 ]] || die "invalid escrow marker"
  echo "SHUN_PACK_ACTIVATION=ALREADY_ENABLED"
  exit 0
fi
cd -- "$release"
# Verify all active data prerequisites before the live marker changes. The
# existing configuration, including an explicit off-sale decision, is never
# overwritten by this routine. On failure the live marker remains absent.
node --env-file="$app/shared/.env" --import tsx scripts/prepare-shun-pack-activation.ts 2>/dev/null \
  || die "database safeguards or approved settings were not ready"
scratch="$(mktemp "$app/shared/.shun-escrow-floor.XXXXXXXX")"
trap 'test -z "${scratch:-}" || rm -f -- "$scratch"' EXIT
printf '%s\n' shun-escrow-v1 > "$scratch"
chmod 644 "$scratch"
[[ "$(readlink -f -- "$app/current")" == "$release" ]] || die "current link changed"
mv -T -- "$scratch" "$floor"
scratch=
echo "SHUN_PACK_ACTIVATION=ENABLED"
