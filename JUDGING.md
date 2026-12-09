# Judge guide

Each judging area, the command or file that shows it, and what you should see. Every command runs
from the repository root on a clean checkout with no API keys. Numbers come from
[`bifrost-shadow/TESTING.md`](bifrost-shadow/TESTING.md), which records how and when each was
measured.

## Fastest path

| Time | What to do | What you should see |
| --- | --- | --- |
| 1 minute | Open <https://relayproof.pallabdas.me/live> | Scorecards for `claude-sonnet-5-5` and `claude-haiku-5-5` against `claude-opus-5-5`, each with a verdict and a 95% lower bound |
| 3 minutes | In the console: the **Ask** tab, then **Promote to canary**, then a simulated outage from the **Rollout** tab's incident controls | The primary answer, a card per candidate (Agrees, Disagrees or Error), a canary rule, then an automatic rollback with its reason in the rollout log. The [user guide](docs/user-guide.md#live-console-live) walks through each tab |
| About 15 minutes | `scripts/verify.sh` | Every CI check on your machine, ending with `All checks passed.` |

`scripts/verify.sh` needs git, Go 1.27.3 or later, a C compiler, curl, Python 3, Node 22 and pnpm.
It clones upstream Bifrost at the pinned commit `ed62e4b`, applies the overlay and patches, builds
the gateway and runs every check below.

## Scoring areas

| Area | Evidence | Command or file | Expected result |
| --- | --- | --- | --- |
| Gateway use case | Shadow traffic, gated promotion and an automatic canary guard, built into the gateway. Bifrost has routing rules and prices but no shadow traffic at `ed62e4b` | [`README.md`](README.md), "How it works" | The diagram: live path above, background evaluation below, nothing below delays the client |
| Originality | Readiness from a 95% Wilson lower bound, not a raw pass rate; promotion refused until ready; the gateway rolls a canary back on confident evidence | [`bifrost-shadow/ARCHITECTURE.md`](bifrost-shadow/ARCHITECTURE.md), "Readiness" | 20 passes out of 20 is `promising`, not `ready` |
| Bifrost integration | A built-in Go plugin on the `PreLLMHook`/`PostLLMHook` interfaces, an `/api/shadow/*` handler, a `config.schema.json` entry, a dashboard page, a Mintlify docs page, strings in 11 UI languages, and promotion through the routing-rules engine | `bifrost-shadow/plugins/shadow/`, `bifrost-shadow/patches/`, [`UPSTREAM_PR.md`](bifrost-shadow/UPSTREAM_PR.md) | `setup.sh` applies five patches to pristine upstream and the gateway builds |
| Problem statement fit | PS04, "Build a Feature the Open-Source Gateway Is Missing": supported interfaces only, standard install, tests and docs at upstream quality | [`bifrost-shadow/SUBMISSION.md`](bifrost-shadow/SUBMISSION.md), "Track choice" | Each PS04 requirement mapped to a file |
| Code substance | Plugin, HTTP API, mock upstream, load generator, fault proxy, front door, site and console | [Repository map](README.md#repository-map) | |
| Plugin tests | 106 top-level tests, race detector, two runs | `(cd bifrost/plugins/shadow && go test -race -count=2 -cover ./...)` | pass, about 90% statement coverage |
| Gateway API tests | 27 handler tests plus the schema | `(cd bifrost/transports && go test -race -count=2 -run 'Shadow\|CELOverlap' ./bifrost-http/handlers/ ./bifrost-http/lib/)` | pass |
| End to end | Key-free demo through a real gateway | `BIFROST_BIN="$PWD/bifrost/tmp/bifrost-http" ./bifrost/examples/shadow-demo/run.sh` | `gpt-4o-mini READY` (lower bound 97.4%), `llama-3.1-8b NOT READY` (67.1%), promotion refused for the weak one, accepted for the ready one, rollback after the simulated incident, guarded ramp to 100% |
| Request-path cost | Go benchmarks | `bifrost-shadow/TESTING.md`, "Benchmarks" | About 100 ns and no allocations for an unsampled request |
| Frontend | Strict TypeScript client and the site's production build | `scripts/verify.sh` (client and site steps) | Clean typecheck, `dist/` built |
| Dashboard page | Vitest helpers and a Playwright suite for Bifrost's own dashboard | `cd bifrost/ui && npx vitest run lib/utils/shadow.test.ts`; [`tests/e2e/features/shadow-traffic/`](bifrost-shadow/tests/e2e/features/shadow-traffic/) | 31 tests pass; Playwright results in `TESTING.md` |
| CI | Every push to `main` and every pull request | [`.github/workflows/shadow.yml`](.github/workflows/shadow.yml) | Backend (setup, race tests, vet, demo, dashboard vitest), TypeScript client, site build |
| Deployment | One Docker container for the backend, a static site | [`bifrost-shadow/deploy/Dockerfile`](bifrost-shadow/deploy/Dockerfile), [`render.yaml`](render.yaml), [`.env.example`](.env.example) | `docker build -f bifrost-shadow/deploy/Dockerfile .` then `docker run --env-file .env -p 10000:10000` serves `/healthz` |
| Real models | One recorded run on Claude through the hosted backend | `bifrost-shadow/TESTING.md`, "Real Claude models on the hosted demo" | Verdicts, judge reasons, a promotion and a rollback on real traffic |
| Security | What the hosted demo exposes and how keys are kept | [`docs/security/threat-model.md`](docs/security/threat-model.md) | `DELETE /api/shadow/records` 403; `/api/config` and `/v1/chat/completions` 404 on the public backend |
| Documentation | Index and reading order | [`docs/README.md`](docs/README.md) | |
| License | Apache-2.0, the same as upstream Bifrost | [`LICENSE`](LICENSE), [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) | |

## Known limits

The [README](README.md#known-limits) lists them. In short: chat completions only, records and the
canary guard are per gateway node, and the overlay targets upstream commit `ed62e4b`.
