#!/usr/bin/env bash
# Import the exact reviewed release commit into the Git object cache only.
# The normal deployment step still takes its own lock and runs every gate.
set -euo pipefail
fail() { printf "SERVER_GIT_SOURCE_RECOVERY=FAILED:%s\n" "$1" >&2; exit 1; }
base="$1" target="$2" repository="$3" digest="$4" mode="$5"
[[ "$mode" == full || "$mode" == skip-db || "$mode" == shun-pack-dark ]]
[[ "$base" =~ ^[0-9a-f]{40}$ && "$target" =~ ^[0-9a-f]{40}$ && "$base" != "$target" ]]
[[ "$repository" == andkdiids/EasonFansClub && "$digest" =~ ^[0-9a-f]{64}$ ]]
app_dir=/home/apps/easonfansclub
repo="$app_dir/repo"
umask 077
bundle="$(mktemp)"
quarantine=""
cleanup() {
  rm -f -- "$bundle"
  if [[ -n "$quarantine" ]]; then rm -rf -- "$quarantine"; fi
}
trap cleanup EXIT
head -c 16777217 > "$bundle"
(( $(wc -c < "$bundle") <= 16777216 )) || fail BUNDLE_SIZE
[[ "$(sha256sum "$bundle" | cut -d ' ' -f 1)" == "$digest" ]] || fail BUNDLE_DIGEST
[[ "$(git bundle list-heads "$bundle")" == "$target HEAD" ]] || fail BUNDLE_HEAD

[[ -f "$app_dir/.deploy.lock" && ! -L "$app_dir/.deploy.lock" ]] || fail DEPLOY_LOCK_FILE
exec 9<>"$app_dir/.deploy.lock"
flock -n 9 || fail DEPLOY_LOCK_BUSY
live="$(deploy_require_expected_production_sha "$app_dir/current" "$app_dir/releases" "$base")" || fail LIVE_SHA
deploy_shun_release_floor_allows "$app_dir" compatible "$base" || fail LIVE_FLOOR
[[ -d "$repo" && ! -L "$repo" ]] || fail REPO_PATH
case "$(git -C "$repo" remote get-url origin)" in
  "git@github.com:$repository.git"|"https://github.com/$repository.git"|"https://github.com/$repository") ;;
  *) fail REPO_ORIGIN ;;
esac
[[ -z "$(git -C "$repo" status --porcelain --untracked-files=all)" ]] || fail REPO_DIRTY
git -C "$repo" cat-file -e "$base^{commit}" || fail BASE_OBJECT
git -C "$repo" bundle verify "$bundle" >/dev/null || fail BUNDLE_PREREQUISITES
# Stage unbundled objects outside the production cache until policy passes.
# The live cache supplies base objects read-only; refs are never imported.
objects="$(git -C "$repo" rev-parse --path-format=absolute --git-path objects)" || fail OBJECT_PATH
[[ "$objects" == "$repo/.git/objects" && -d "$objects" && ! -L "$objects" ]] || fail OBJECT_PATH
quarantine="$(mktemp -d)" || fail QUARANTINE
mkdir -- "$quarantine/pack" || fail QUARANTINE
if ! (
  export GIT_OBJECT_DIRECTORY="$quarantine" GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects"
  git -C "$repo" -c fetch.fsckObjects=true bundle unbundle "$bundle" >/dev/null || fail BUNDLE_IMPORT
  [[ "$(git -C "$repo" rev-parse "$target^{commit}")" == "$target" ]] || fail TARGET_OBJECT
  git -C "$repo" merge-base --is-ancestor "$base" "$target" || fail TARGET_ANCESTRY
  # Same acceptance as the normal deploy following a successful fetch.
  if ! deploy_shun_normal_successor "$mode" "$repo" "$live" "$base" "$target"; then
    deploy_shun_release_floor_allows "$app_dir" compatible "$target" || fail TARGET_FLOOR
    deploy_require_dark_pack_commit_mode "$mode" "$repo" "$target" || fail TARGET_MODE
  fi
); then
  exit 1
fi
git -C "$repo" -c fetch.fsckObjects=true bundle unbundle "$bundle" >/dev/null || fail CACHE_IMPORT
[[ "$(git -C "$repo" rev-parse "$target^{commit}")" == "$target" ]] || fail CACHE_TARGET
echo "SERVER_GIT_SOURCE_RECOVERY=VERIFIED"
