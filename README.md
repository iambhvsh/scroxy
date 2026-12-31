# scroxy

[![CI](https://github.com/iambhvsh/scroxy/actions/workflows/ci.yml/badge.svg)](https://github.com/iambhvsh/scroxy/actions/workflows/ci.yml)
[![CodeQL](https://github.com/iambhvsh/scroxy/actions/workflows/codeql.yml/badge.svg)](https://github.com/iambhvsh/scroxy/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Webhook-based "now playing" server for Cloudflare Workers and Durable Objects. Push playback events from any
music player, then read `nowPlaying` and `lastPlayed` over HTTP.

- **Correct under concurrency.** State lives in a single-writer SQLite Durable Object, so a track change that
  fires `scrobble` and `playing` at the same instant never loses an update. This is verified against the real
  Workers runtime on every CI run, not just a mock.
- **Safe by default.** Constant-time secret checks, strict input sanitization, HTTPS-only URLs, native
  rate limiting, hardened response headers, and no secrets in logs.
- **Operable.** Liveness and readiness probes, request IDs on every response, structured JSON logs, and a
  runbook.
- **Stable contract.** Versioned `/v1` API described by an [OpenAPI spec](docs/openapi.yaml) that the test suite
  holds the implementation to.

## Quick start

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler secret put WEBHOOK_SECRET
pnpm run deploy
```

Then verify:

```bash
curl https://scroxy.<subdomain>.workers.dev/v1/ready
curl -X POST https://scroxy.<subdomain>.workers.dev/v1/scrobble \
  -H "Authorization: Bearer <WEBHOOK_SECRET>" -H "Content-Type: application/json" \
  -d '{"event":"playing","name":"Track","artist":"Artist","durationSec":210}'
curl https://scroxy.<subdomain>.workers.dev/v1/activity
```

More detail: [docs/setup.md](docs/setup.md). Integrating a player: [docs/players.md](docs/players.md).

### Setup with an agent

```text
Clone https://github.com/iambhvsh/scroxy, read AGENTS.md and docs/setup.md, install dependencies with pnpm, set WEBHOOK_SECRET, run `pnpm run validate`, deploy with wrangler, and verify /v1/ready, POST /v1/scrobble, and GET /v1/activity.
```

## API

Full contract: [docs/openapi.yaml](docs/openapi.yaml). `/v1/*` is the stable surface; the unversioned paths are
permanent aliases for existing players.

| Method | Path                                          | Auth                    | Purpose                                                    |
| ------ | --------------------------------------------- | ----------------------- | ---------------------------------------------------------- |
| `POST` | `/v1/scrobble` (`/scrobble`, `/webhook`, `/`) | `WEBHOOK_SECRET`        | Record `playing`, `scrobble`, `paused`, `stopped`          |
| `GET`  | `/apis/listenbrainz/1/validate-token`         | `Token WEBHOOK_SECRET`  | ListenBrainz token validation                              |
| `POST` | `/apis/listenbrainz/1/submit-listens`         | `Token WEBHOOK_SECRET`  | ListenBrainz `playing_now`, `single`, and `import` submits |
| `POST` | `/2.0`                                        | `WEBHOOK_SECRET`        | Last.fm AudioScrobbler 2.0 compatible endpoint             |
| `GET`  | `/v1/activity` (`/activity`, `/`)             | none, or `PROXY_SECRET` | Returns `{ nowPlaying, lastPlayed }`                       |
| `GET`  | `/v1/health` (`/health`)                      | none                    | Liveness. Always `200` while the worker runs               |
| `GET`  | `/v1/ready` (`/ready`)                        | none                    | Readiness. `503` if it cannot serve traffic                |

`HEAD` is supported on all `GET` routes. Every response includes `X-Request-Id`; quote it when reporting problems.
Authenticate with `Authorization: Bearer <secret>` or the `x-webhook-secret` header.

`playing` expires after `durationSec + 30` seconds (clamped to 60 to 1800 seconds), or `NOW_PLAYING_TTL_SECONDS`
when no duration is sent, if no `stopped` or `scrobble` event arrives.

## Configuration

Variables in `wrangler.jsonc` (per environment):

| Variable                    | Default      | Description                                                                          |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------ |
| `ENVIRONMENT`               | `production` | Label added to every log line (`production`, `staging`)                              |
| `LOG_LEVEL`                 | `info`       | `debug`, `info`, `warn`, `error`, or `silent`                                        |
| `ALLOWED_ORIGIN`            | `*`          | Comma-separated origins (`https://example.com,https://*.example.com`) or `*`         |
| `CACHE_TTL_SECONDS`         | `15`         | Edge cache TTL for public reads. `0` disables caching                                |
| `NOW_PLAYING_TTL_SECONDS`   | `300`        | Default `nowPlaying` lifetime when no duration is sent                               |
| `RATE_LIMIT_MAX`            | `60`         | Requests per client IP per window. **Must equal** the `RATE_LIMITER` binding `limit` |
| `RATE_LIMIT_WINDOW_SECONDS` | `60`         | Window length. **Must equal** the binding `period` (Cloudflare allows `10` or `60`)  |

Secrets (set with `wrangler secret put`, or in `.dev.vars` locally; see `.dev.vars.example`):

- `WEBHOOK_SECRET` — Required for `POST`. Without it, writes return `503` (fail closed).
- `PROXY_SECRET` — Optional. When set, reads require the `x-proxy-secret` header and are never cached.

Bindings: `SCROXY_DO` (Durable Object) and `RATE_LIMITER` (Rate Limiting). The `namespace_id` in `ratelimits` must
be unique within your Cloudflare account. Change it if `1001` is already in use. If the `RATE_LIMITER` binding is
removed, scroxy falls back to a best-effort edge-cache limiter, which is **not atomic** and is per data center.

## Development

```bash
pnpm run lint            # Biome lint + format check
pnpm run check           # TypeScript (strict)
pnpm test                # Unit, integration, OpenAPI contract, and config tests
pnpm run test:coverage   # Same, with coverage gates (lines 90%, branches 80%)
pnpm run test:e2e        # Boots the real Workers runtime (workerd) and tests concurrency, persistence, rate limiting
pnpm run openapi:lint    # Lint docs/openapi.yaml
pnpm run validate        # Everything CI runs
pnpm run dev             # Local wrangler server
```

## Documentation

| Doc                                          | What it covers                                           |
| -------------------------------------------- | -------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md) | Components, data flow, consistency and failure modes     |
| [docs/operations.md](docs/operations.md)     | Deploy, rollback, monitoring, alerts, incident playbooks |
| [docs/threat-model.md](docs/threat-model.md) | Assets, threats, mitigations, and accepted risks         |
| [docs/adr](docs/adr)                         | Architecture decision records                            |
| [CONTRIBUTING.md](CONTRIBUTING.md)           | How to propose and ship changes                          |
| [SECURITY.md](SECURITY.md)                   | How to report a vulnerability                            |
| [CHANGELOG.md](CHANGELOG.md)                 | Release history                                          |

## License

[MIT](LICENSE) — Bhavesh Patil ([@iambhvsh](https://github.com/iambhvsh))
