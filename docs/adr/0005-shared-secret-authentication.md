# 0005. Shared-secret authentication

Status: Accepted.

## Context

Writers are music players, often community-built clients where users paste a URL and a secret. Requiring request signing
(HMAC with timestamps) would raise the integration bar for every client author.

## Decision

Authenticate writes with one static secret, accepted as `Authorization: Bearer` or `x-webhook-secret`, compared in constant
time. Rely on HTTPS for confidentiality and on rate limiting (applied to failed attempts too) against guessing. Reads are
public unless `PROXY_SECRET` is set.

## Consequences

- Trivial for players to integrate.
- Replay of a captured request is possible. The impact is limited to re-setting display state, so this is an accepted risk.
- No per-player identity, scoping, or revocation. Rotation replaces the single secret (see the runbook).
