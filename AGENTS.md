# AGENTS.md

`scroxy` is a Cloudflare Worker for webhook-based scrobbling (`POST /v1/scrobble`) and reading listening activity
(`GET /v1/activity`), backed by a SQLite Durable Object (`ScroxyState`). Read `CONTRIBUTING.md` and `docs/architecture.md` first.

## Files

- `src/index.ts` — Entrypoint: request ID, structured request log, global error boundary, standard headers
- `src/router.ts` — Route table, rate limiting, and handlers (`activity`, `scrobble`, `health`, `ready`)
- `src/durable.ts` — `ScroxyState` Durable Object (serialized state updates). **No `await` between storage `get` and `put`.**
- `src/store.ts` — Pure state transitions, state normalization, and the Durable Object client
- `src/auth.ts` — Constant-time secret verification
- `src/validate.ts` — Webhook payload validation and normalization
- `src/listenbrainz.ts` — ListenBrainz `submit-listens` parser and response types
- `src/lastfm.ts` — Last.fm AudioScrobbler 2.0 parser and response types
- `src/limiter.ts` — Per-IP rate limiter (`RATE_LIMITER` binding, edge-cache fallback, fails open)
- `src/cache.ts` — Edge Cache API helpers (cache-aside, invalidate on write)
- `src/cors.ts` — Origin and wildcard-subdomain CORS handling
- `src/http.ts` — JSON responses, request IDs, security headers
- `src/log.ts` — Structured JSON logger
- `src/sanitize.ts` — String, date, and HTTPS URL helpers
- `src/types.ts` — Shared types
- `tests/unit/` — Pure-logic tests; `tests/*.test.ts` — integration, OpenAPI contract, and config tests
- `tests/e2e/` — Boots the real Workers runtime (`wrangler dev`) for concurrency, persistence, rate limiting
- `docs/` — setup, players, architecture, operations, threat model, ADRs, `openapi.yaml`

## Commands

```bash
pnpm install
pnpm run validate      # lint + types + coverage + OpenAPI + e2e (what CI runs)
pnpm run lint:fix      # auto-fix formatting
pnpm test              # fast tests
pnpm run test:e2e      # real runtime tests
pnpm run dev           # wrangler dev
pnpm run deploy        # production; deploy:staging for staging
```

## Conventions

- Strict TypeScript (`noImplicitAny`, `noUncheckedIndexedAccess`); no `any`, no non-null assertions. Biome enforces style.
- Single-word module names under `src/`.
- Keep `RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW_SECONDS` equal to the `RATE_LIMITER` binding in every environment (a test checks).
- Any behaviour change updates `docs/openapi.yaml`, `CHANGELOG.md`, and the version in `package.json` (a test checks all three agree).
- GitHub Actions must be pinned to full commit SHAs.
- Never commit `.dev.vars` or secrets, and never log headers or request bodies.
