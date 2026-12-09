#!/usr/bin/env bash
# Run every check CI runs, from a clean checkout, in one command:
#
#   scripts/verify.sh            # backend, demo, client and site
#   SKIP_SITE=1 scripts/verify.sh
#
# Needs git, Go 1.27.3+, a C compiler, curl, Python 3, Node 22 and pnpm. No API keys.
# Each step prints PASS or stops with the failing command's output.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

step() { printf '\n==> %s\n' "$*"; }
pass() { printf 'PASS  %s\n' "$*"; }

step "Build Bifrost at the pinned commit with the shadow plugin (setup.sh)"
SKIP_UI=1 bifrost-shadow/scripts/setup.sh
pass "setup.sh: overlay applied, plugin and handler tests, gateway built"

step "Plugin tests with the race detector"
(cd bifrost/plugins/shadow && go test -race -count=2 -cover ./...)
pass "plugin race tests"

step "Gateway handler and schema tests with the race detector"
(cd bifrost/transports && go test -race -count=2 -run 'Shadow|CELOverlap' ./bifrost-http/handlers/ ./bifrost-http/lib/)
pass "handler race tests"

step "go vet"
(cd bifrost/plugins/shadow && go vet ./...)
(cd bifrost/transports && go vet ./bifrost-http/handlers/ ./bifrost-http/lib/ ./bifrost-http/server/)
(cd bifrost/examples/shadow-demo && GOWORK=off go vet ./... && GOWORK=off go test ./...)
pass "go vet and demo tool tests"

step "Key-free end-to-end demo through a real gateway"
BIFROST_BIN="$root/bifrost/tmp/bifrost-http" ./bifrost/examples/shadow-demo/run.sh
pass "demo: verdicts, gated promotion, canary guard rollback, guarded ramp"

step "TypeScript client, strict"
npx --yes -p typescript@5.6.3 tsc --noEmit --strict --target es2022 --module esnext \
  --moduleResolution bundler --lib es2022,dom --noUnusedLocals --noUnusedParameters \
  bifrost-shadow/api/client/shadowClient.ts
cmp bifrost-shadow/api/client/shadowClient.ts bifrost-shadow/site/src/live/shadowClient.ts
pass "client typecheck; site copy matches"

if [ "${SKIP_SITE:-0}" != "1" ]; then
  step "Site typecheck and production build"
  (cd bifrost-shadow/site && pnpm install --frozen-lockfile && pnpm build)
  pass "site build"
fi

printf '\nAll checks passed.\n'
