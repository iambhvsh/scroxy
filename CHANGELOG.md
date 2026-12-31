# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-31

### Added

- ListenBrainz-compatible endpoints: `GET /apis/listenbrainz/1/validate-token` (supports `Authorization: Token`/`Bearer`/raw, `x-webhook-secret`, and `?token=` per ListenBrainz spec) and `POST /apis/listenbrainz/1/submit-listens` (header auth only).
- Last.fm AudioScrobbler 2.0 compatible endpoint: `POST /2.0`, supporting `track.updateNowPlaying`, `track.scrobble` (single or indexed batch up to 50), `track.love`, `track.unlove`, `auth.getMobileSession`, `auth.getSession`, and `user.getInfo`, authenticating strictly with `WEBHOOK_SECRET` via `x-webhook-secret`, `Authorization: Bearer <WEBHOOK_SECRET>`, or session key `sk` (never `api_key`).
- `observability.traces.enabled: true` in `wrangler.jsonc`.

## [1.1.0] - 2026-12-02

### Added

- Versioned API: `/v1/scrobble`, `/v1/activity`, `/v1/health`, `/v1/ready`. Unversioned paths remain as permanent aliases.
- `GET /ready` readiness probe that verifies configuration and Durable Object reachability.
- `X-Request-Id` on every response (inbound IDs are reused when well-formed) and structured JSON logs with `LOG_LEVEL` and `ENVIRONMENT`.
- Security headers on every response (`nosniff`, strict CSP, HSTS, `no-referrer`).
- `405` responses now include an `Allow` header.
- `CACHE_TTL_SECONDS=0` disables edge caching.
- OpenAPI 3.1 specification (`docs/openapi.yaml`), linted in CI and enforced by a contract test.
- Native `RATE_LIMITER` binding enabled by default, plus a `staging` environment in `wrangler.jsonc`.
- End-to-end test suite that runs against the real Workers runtime (workerd), including a concurrency regression test, restart persistence, and rate limiting.
- Biome lint and format, coverage gates, CodeQL, dependency review, Dependabot, SHA-pinned GitHub Actions, and a gated deploy workflow.
- Architecture, operations runbook, threat model, ADRs, CONTRIBUTING, CODE_OF_CONDUCT, and issue/PR templates.

### Changed

- Source split into focused modules (`router`, `http`, `log`, `cache`); behaviour unchanged unless noted below.
- Authentication now runs **before** the Durable Object binding check, so unauthenticated callers cannot learn deployment state.
- The edge cache is **invalidated** after writes instead of overwritten, so two concurrent writes can no longer leave an intermediate state cached.
- A failing rate-limit binding now **fails open** and logs a warning rather than failing the request.
- Stored state is validated on read; corrupt data is treated as empty rather than served.
- Wrangler `deploy` script targets the top-level environment explicitly (`--env ""`).

### Removed

- The in-memory state fallback. A missing `SCROXY_DO` binding is now always a `503`, never silent data loss.

## [1.0.0]

Initial release: webhook ingestion, Durable Object state, CORS, rate limiting, and edge caching.
