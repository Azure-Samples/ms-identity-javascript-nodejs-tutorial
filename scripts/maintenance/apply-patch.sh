#!/usr/bin/env bash
# Only data files may enter a trusted publisher checkout. Never install from them here.
set -euo pipefail
patch=${1:?candidate patch required}
git apply --index -- "$patch"
test -z "$(git diff --cached --summary)"
files=$(git diff --cached --name-only)
test -n "$files"
while IFS= read -r file; do
  case "$file" in
    Common/msal-node-wrapper/package.json|Common/msal-node-wrapper/package-lock.json|\
    5-AdvancedScenarios/1-call-graph-bff/App/package.json|5-AdvancedScenarios/1-call-graph-bff/App/package-lock.json|\
    1-Authentication/1-sign-in/App/package-lock.json|2-Authorization/1-call-graph/App/package-lock.json|\
    4-AccessControl/1-app-roles/App/package-lock.json|4-AccessControl/2-security-groups/App/package-lock.json) ;;
    *) echo 'Candidate modifies a non-maintained path.' >&2; exit 1 ;;
  esac
done <<< "$files"
git restore --staged -- .
