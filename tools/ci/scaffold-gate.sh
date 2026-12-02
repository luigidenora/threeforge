#!/usr/bin/env bash
# Scaffolds one profile from tools/ci/profiles.json into a fresh directory and runs every gate a generated
# project must pass: install, typecheck + lint + unit tests + build, the browser tests (budgets, baked models),
# the forge detector and the bake freshness check. Usage: tools/ci/scaffold-gate.sh <profile> [work-dir]
set -euo pipefail

profile="$1"
root="$(cd "$(dirname "$0")/../.." && pwd)"
forge="$root/plugins/forge/skills/forge/scripts/forge"
work="${2:-${RUNNER_TEMP:-$root/.work}/scaffold-$profile}"

rm -rf "$work"
mkdir -p "$work"
cd "$work"

answers="$(node -e "const p=require('$root/tools/ci/profiles.json')['$profile']; if(!p) process.exit(2); console.log(JSON.stringify(p.answers))")"
"$forge" init --dir . --name "ci-$profile" --answers "$answers" >/dev/null

node -e "const p=require('$root/tools/ci/profiles.json')['$profile']; for (const [k,v] of Object.entries(p.decide)) console.log(k+' '+v)" | while read -r id option; do
  "$forge" decide "$id" "$option" --source user --note "CI profile $profile" >/dev/null
done

echo "::group::scaffold $profile"
"$forge" recommend
"$forge" scaffold
echo "::endgroup::"

echo "::group::npm install"
npm install --no-audit --no-fund --loglevel=error
# CI installs the Chromium of the project's own Playwright; locally CHROMIUM_PATH (forge doctor) points at one.
if [ -n "${CI:-}" ] && [ -z "${CHROMIUM_PATH:-}" ]; then npx playwright install --with-deps chromium; fi
echo "::endgroup::"

npm run check
npm run test:browser 2>&1 | tee browser.log
grep -m1 "backend:" browser.log || true
"$forge" check
"$forge" bake --check
