#!/usr/bin/env bash
set -euo pipefail
guard=$(cd "$(dirname "$0")" && pwd)/apply-patch.sh
start=$PWD
dir=$(mktemp -d -t msal-patch-test.XXXXXXXX)
trap 'cd "$start" && rm -rf -- "$dir"' EXIT
cd "$dir"
git init -q
mkdir -p Common/msal-node-wrapper
manifest=Common/msal-node-wrapper/package.json
printf '{}\n' > "$manifest"
printf 'trusted\n' > publisher.sh
git add .
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm fixture

printf '{"version":"1"}\n' > "$manifest"
git diff --output=allowed.patch
git restore "$manifest"
bash "$guard" allowed.patch
grep -qx '{"version":"1"}' "$manifest"
git restore "$manifest"

printf 'changed\n' > publisher.sh
git diff --output=script.patch
git restore publisher.sh
git update-index --chmod=+x "$manifest"
git diff --cached --output=mode.patch
git restore --staged "$manifest"
git rm -q "$manifest"
git diff --cached --output=delete.patch
git restore --staged --worktree "$manifest"
for patch in script.patch mode.patch delete.patch; do
  if bash "$guard" "$patch"; then
    echo "Guard incorrectly accepted $patch" >&2
    exit 1
  fi
  git restore --source=HEAD --staged --worktree .
done
echo 'Patch guard: allowed manifest change; rejected script, mode and deletion.'
