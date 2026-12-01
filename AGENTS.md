# AGENTS.md

`scroxy` is a Cloudflare Worker for webhook-based scrobbling (`POST /scrobble`) and reading listening activity (`GET /`) backed by a SQLite Durable Object (`ScroxyState`).

## Files

- `src/index.ts` — HTTP router (`GET /`, `HEAD /`, `GET /health`, `POST /scrobble`) and global error handler
- `src/durable.ts` — `ScroxyState` Durable Object for serialized state updates
- `src/store.ts` — `ScrobbleStore` interface, state transitions, and in-memory test fallback
- `src/auth.ts` — Constant-time secret verification
- `src/validate.ts` — Webhook payload validation and normalization
- `src/limiter.ts` — Per-IP rate limiter (`RATE_LIMITER` binding or edge cache)
- `src/cache.ts` — Edge Cache API helper
- `src/cors.ts` — Origin and wildcard-subdomain CORS handling
- `src/sanitize.ts` — String, date, and HTTPS URL helpers
- `src/types.ts` — `Env`, `Track`, `Activity`, and `WebhookInput` types
- `tests/worker.test.ts` — Unit tests (`node --test`)
- `docs/setup.md` — Deployment steps
- `docs/players.md` — Player/YouTube client webhook format

## Commands

```bash
pnpm install
pnpm run check   # tsc --noEmit
pnpm test        # node --test tests/*.test.ts
pnpm run dev     # wrangler dev
pnpm run deploy  # wrangler deploy
```

## Conventions

- Strict TypeScript (`noImplicitAny`, `noUncheckedIndexedAccess`); no `any`.
- Single-word module names under `src/`.
- Run `pnpm run check` and `pnpm test` after edits.
- Never commit `.dev.vars` or secrets.
