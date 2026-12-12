#!/usr/bin/env bash
# Import the exact reviewed release commit into the Git object cache only.
# The normal deployment step still takes its own lock and runs every gate.
set -euo pipefail
base="$1" target="$2" repository="$3" digest="$4" mode="$5"
[[ "$mode" == skip-db || "$mode" == shun-pack-dark ]]
[[ "$base" =~ ^[0-9a-f]{40}$ && "$target" =~ ^[0-9a-f]{40}$ && "$base" != "$target" ]]
[[ "$repository" == andkdiids/EasonFansClub && "$digest" =~ ^[0-9a-f]{64}$ ]]
app_dir=/home/apps/easonfansclub
repo="$app_dir/repo"
umask 077
bundle="$(mktemp)"
trap 'rm -f -- "$bundle"' EXIT
head -c 16777217 > "$bundle"
(( $(wc -c < "$bundle") <= 16777216 ))
[[ "$(sha256sum "$bundle" | cut -d ' ' -f 1)" == "$digest" ]]
[[ "$(git bundle list-heads "$bundle")" == "$target HEAD" ]]

[[ -f "$app_dir/.deploy.lock" && ! -L "$app_dir/.deploy.lock" ]]
exec 9<>"$app_dir/.deploy.lock"
flock -n 9
deploy_require_expected_production_sha "$app_dir/current" "$app_dir/releases" "$base" >/dev/null
deploy_shun_release_floor_allows "$app_dir" compatible "$base"
deploy_shun_release_floor_allows "$app_dir" compatible "$target"
[[ -d "$repo" && ! -L "$repo" ]]
case "$(git -C "$repo" remote get-url origin)" in
  "git@github.com:$repository.git"|"https://github.com/$repository.git"|"https://github.com/$repository") ;;
  *) exit 1 ;;
esac
[[ -z "$(git -C "$repo" status --porcelain --untracked-files=all)" ]]
git -C "$repo" cat-file -e "$base^{commit}"
git -C "$repo" bundle verify "$bundle" >/dev/null
git -C "$repo" -c fetch.fsckObjects=true bundle unbundle "$bundle" >/dev/null
[[ "$(git -C "$repo" rev-parse "$target^{commit}")" == "$target" ]]
git -C "$repo" merge-base --is-ancestor "$base" "$target"
deploy_require_dark_pack_commit_mode "$mode" "$repo" "$target"
echo "SERVER_GIT_SOURCE_RECOVERY=VERIFIED"
