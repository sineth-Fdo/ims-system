#!/usr/bin/env bash
#
# Reproduce a Vercel build on this machine, so a failing deploy can be caught before pushing.
#
# A local `npm run build` can pass where Vercel fails, because locally:
#   * ~/.npmrc may be logged in to a private registry that Vercel cannot reach,
#   * .env supplies secrets that Vercel may not have,
#   * node_modules, the generated Prisma client and npm's download cache (~/.npm) already exist.
# This script removes all three: it copies the project to an empty temp folder (no .env, no
# node_modules), installs with `npm ci` using an empty npm cache and ignoring your personal npm
# config, and builds with no app secrets in the environment. The empty cache matters: with
# packages already cached, npm never contacts the registry and a broken one goes unnoticed.
#
# Usage (from anywhere inside the project):
#   npm run check:vercel            # the files Git would include: committed + uncommitted changes
#   npm run check:vercel -- --head  # only the last commit (what Vercel builds after a push)
#   npm run check:vercel -- --keep  # keep the temp folder afterwards
#
# The temp folder is removed after a successful run and kept after a failure, for inspection.

set -euo pipefail

mode="working"
keep=0
for arg in "$@"; do
  case "$arg" in
    --head) mode="head" ;;
    --keep) keep=1 ;;
    -h | --help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

root="$(git rev-parse --show-toplevel)"
dir="$(mktemp -d "${TMPDIR:-/tmp}/vercel-check.XXXXXX")"
npm_cache="$(mktemp -d "${TMPDIR:-/tmp}/vercel-check-npm-cache.XXXXXX")"
step() { printf '\n\033[1m==> %s\033[0m\n' "$1"; }

finish() {
  local status=$?
  rm -rf "$npm_cache"
  if [ "$status" -eq 0 ]; then
    if [ "$keep" -eq 1 ]; then echo "Build folder kept: $dir"; else rm -rf "$dir"; fi
    printf '\n\033[32m✔ Vercel-style build passed.\033[0m\n'
  else
    printf '\n\033[31m✘ Vercel-style build failed (exit %s).\033[0m Build folder kept for inspection: %s\n' "$status" "$dir"
  fi
}
trap finish EXIT

step "Copying the project ($mode) to $dir"
cd "$root"
if [ "$mode" = "head" ]; then
  echo "Commit: $(git log -1 --format='%h %s')"
  git archive HEAD | tar -x -C "$dir"
else
  # Tracked and untracked files, minus anything .gitignore excludes (.env, node_modules, .next, ...).
  # Files deleted locally but not yet committed are skipped.
  git ls-files -co --exclude-standard -z |
    while IFS= read -r -d '' file; do [ -e "$file" ] && printf '%s\0' "$file"; done |
    rsync -a --from0 --files-from=- ./ "$dir/"
fi
for secret in .env .env.local .env.production; do
  [ -e "$dir/$secret" ] && { echo "Refusing to continue: $secret was copied (is it committed?)" >&2; exit 1; }
done

# A minimal environment, as on Vercel: no DATABASE_URL, Supabase keys or other secrets from your
# shell; NPM_CONFIG_USERCONFIG=/dev/null so ~/.npmrc (registry, login tokens) is ignored; and an
# empty npm cache so every package is really downloaded.
run_clean() {
  env -i \
    PATH="$PATH" HOME="$HOME" TERM="${TERM:-dumb}" LANG="${LANG:-C.UTF-8}" \
    CI=1 NEXT_TELEMETRY_DISABLED=1 NPM_CONFIG_USERCONFIG=/dev/null NPM_CONFIG_CACHE="$npm_cache" NPM_CONFIG_LOGS_DIR="$dir/.npm-logs" \
    "$@"
}

cd "$dir"
step "Node $(node -v), npm $(npm -v)"
# Vercel picks Node from "engines" in package.json; CI and nvm read .nvmrc. They must agree, and
# this check must run on the same major version, or it isn't testing what Vercel will build.
engines_major="$(node -p 'String(require("./package.json").engines?.node ?? "").match(/\d+/)?.[0] ?? ""')"
nvmrc_major="$(tr -dc '0-9.' < .nvmrc 2>/dev/null | cut -d. -f1)"
local_major="$(node -p 'process.versions.node.split(".")[0]')"
if [ -z "$engines_major" ] || [ "$engines_major" != "$nvmrc_major" ]; then
  echo "Node version mismatch: package.json engines.node is '${engines_major:-unset}', .nvmrc is '${nvmrc_major:-missing}'. Set both to the same major version." >&2
  exit 1
fi
if [ "$local_major" != "$engines_major" ]; then
  echo "This machine runs Node $local_major, but Vercel will use Node $engines_major (package.json engines). Switch first, e.g. 'nvm use'." >&2
  exit 1
fi

step "npm ci (fresh install: empty npm cache, personal npm config ignored)"
run_clean npm ci --no-audit --no-fund

step "npm run build (no secrets)"
run_clean npm run build
