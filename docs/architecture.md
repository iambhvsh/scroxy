# Architecture

## Overview

```mermaid
flowchart LR
  P[Music player] -->|POST /v1/scrobble<br/>Bearer WEBHOOK_SECRET| W
  R[Website / reader] -->|GET /v1/activity| W
  subgraph CF[Cloudflare edge]
    W[Worker<br/>router, auth, validation] --> RL[Rate Limiting binding]
    W --> C[(Edge cache<br/>per data center)]
    W -->|single instance 'default'| DO[(ScroxyState<br/>Durable Object, SQLite)]
  end
```

| Component         | File                  | Responsibility                                                                   |
| ----------------- | --------------------- | -------------------------------------------------------------------------------- |
| Entrypoint        | `src/index.ts`        | Request ID, structured request log, global error boundary, standard headers      |
| Router            | `src/router.ts`       | Route table, rate limiting, handlers (`activity`, `scrobble`, `health`, `ready`) |
| Durable Object    | `src/durable.ts`      | Single-writer state, serialized read-modify-write                                |
| State transitions | `src/store.ts`        | Pure `(state, event) -> state` logic and the Durable Object client               |
| Validation        | `src/validate.ts`     | Accepts many player dialects, normalizes to one `WebhookInput`                   |
| ListenBrainz      | `src/listenbrainz.ts` | Parses ListenBrainz `submit-listens` payloads into `WebhookInput` events         |
| Last.fm           | `src/lastfm.ts`       | Parses Last.fm AudioScrobbler 2.0 form payloads into `WebhookInput` events       |
| Sanitization      | `src/sanitize.ts`     | Length caps, HTTPS-only URLs, date normalization                                 |
| Auth              | `src/auth.ts`         | Constant-time secret comparison                                                  |
| CORS              | `src/cors.ts`         | Strict origin parsing, wildcard subdomains                                       |
| Rate limiter      | `src/limiter.ts`      | Native binding, with a best-effort fallback                                      |
| Edge cache        | `src/cache.ts`        | Cache-aside for public reads, invalidated on write                               |

## Request lifecycle

1. `index.ts` assigns a request ID and starts the timer.
2. `router.ts` answers `OPTIONS`, enforces CORS, and looks up the route.
3. Liveness (`/health`) answers immediately. Every other request passes the rate limiter first, **including requests
   that later fail authentication**, which blunts secret guessing.
4. The handler authenticates, then checks that the Durable Object binding exists, then does its work.
5. `index.ts` stamps `X-Request-Id` and security headers on whatever came back, logs one structured line, and converts any
   thrown error into a JSON `500` that carries the request ID but never internal detail.

## Consistency model

All state is one JSON document in one Durable Object. Durable Objects process events for an instance one at a time and
close their input gate during storage operations, so a read-modify-write that has no unrelated `await` between `get` and
`put` cannot interleave with another event.

`durable.ts` therefore reads and parses the request body **before** touching storage. This is not a style preference. The
end-to-end suite contains a regression test (`scrobble(A)` and `playing(B)` fired in parallel, 60 rounds) and it was
verified to fail immediately when a yield is inserted between the read and the write.

Reads are eventually consistent only through the optional edge cache:

- Public reads may be up to `CACHE_TTL_SECONDS` stale (default 15 s), plus a downstream `stale-while-revalidate` window.
- Writes invalidate the cache **in the data center that handled the write** only. Other locations converge within the TTL.
- Authenticated reads (`PROXY_SECRET`) and `CACHE_TTL_SECONDS=0` bypass caching entirely and are always current.

## Failure modes

| Failure                          | Behaviour                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `WEBHOOK_SECRET` unset           | `POST` returns `503` (fail closed). `/ready` reports `webhookSecret: missing`.                 |
| `SCROXY_DO` binding missing      | Authenticated calls get `503`. There is no in-memory fallback, so no silent data loss.         |
| Durable Object throws            | `500` with request ID, error logged with the same ID. `/ready` reports `durableObject: error`. |
| Rate-limit binding errors        | **Fails open**: the request proceeds and a `rate_limiter_degraded` warning is logged.          |
| Cache API unavailable or corrupt | Treated as a cache miss. Never fails a request.                                                |
| Corrupt stored state             | Normalized to empty state on read rather than served or crashing.                              |
| Out-of-order events              | `stopped`/`paused` carrying a track identity cannot clear a different, newer track.            |

## Data

State is intentionally ephemeral: a current track with an expiry and the last completed track. There is no history and
no PII beyond what players choose to send (track titles). Losing the Durable Object loses nothing that cannot be
repopulated by the next `playing` event, so there is no backup requirement. See [operations.md](operations.md).

## Scaling characteristics

One Durable Object instance serves all events, which fits the single-user model and gives serializability for free.
Public reads are absorbed by the edge cache and do not reach the Durable Object, and the rate limiter caps write volume per
client.
