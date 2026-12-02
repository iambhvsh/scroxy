# 0002. Native rate limiting, failing open

Status: Accepted.

## Context

The first limiter counted requests with a read-then-write on the Cache API. That is neither atomic nor shared between
data centers, so it throttles poorly under exactly the parallel load it exists for.

## Decision

Ship Cloudflare's native Rate Limiting binding (`RATE_LIMITER`) enabled by default. Keep the cache-based limiter only as a
documented best-effort fallback for when the binding is removed and for local unit tests. If the binding throws, **allow
the request** and log `rate_limiter_degraded`.

The binding's limit and period are static config, so `RATE_LIMIT_MAX` and `RATE_LIMIT_WINDOW_SECONDS` must mirror them for
accurate headers. A config test enforces that they agree.

## Consequences

- Real, atomic per-location limiting out of the box.
- A limiter outage cannot take the whole service down, at the price of temporarily unthrottled traffic. For a hobby-scale
  status service availability matters more than strictness. Revisit if this ever fronts something sensitive.
- `namespace_id` is account-global, so operators must keep it unique.
