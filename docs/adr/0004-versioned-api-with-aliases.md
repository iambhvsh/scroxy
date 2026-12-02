# 0004. Versioned `/v1` API with permanent aliases

Status: Accepted.

## Context

Third-party players hard-code the original paths (`/scrobble`, `/`, `/webhook`). Breaking them is costly, but an unversioned
API leaves no room to evolve.

## Decision

Introduce `/v1/*` as the documented, stable contract. Keep every original path as a permanent alias that routes to the same
handler. The OpenAPI document lists both, and a contract test fails if the spec and the route table diverge.

## Consequences

- Existing integrations never break; new work targets `/v1`.
- A future incompatible change ships as `/v2` alongside `/v1`.
- Aliases share one operation in the spec, so tooling that expects unique paths may show duplicates.
