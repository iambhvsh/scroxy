# Threat model

Method: a lightweight STRIDE pass over each trust boundary. Scope is the Worker and its bindings; Cloudflare's platform
security is out of scope.

## Assets

| Asset                     | Why it matters                                                          |
| ------------------------- | ----------------------------------------------------------------------- |
| `WEBHOOK_SECRET`          | Lets anyone rewrite what the owner appears to be listening to           |
| `PROXY_SECRET` (optional) | Gates private reads                                                     |
| Activity data             | Listening habits. Public by default **by design**                       |
| Availability              | A status widget that errors or hangs reflects badly on the owner's site |

## Trust boundaries

1. Internet to Worker (untrusted clients, players holding the webhook secret, anonymous readers).
2. Worker to Durable Object (trusted internal call carrying already-validated data).

## Threats and mitigations

| #   | Threat (STRIDE)                                                            | Mitigation                                                                                                                                   | Residual risk                                                                             |
| --- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | **S**poofing: guess or brute-force the webhook secret                      | Constant-time compare (SHA-256 digests); every request, including failed auth, is rate limited; secret is operator-chosen                    | Low if the secret is long and random. **Use at least 32 random characters.**              |
| 2   | **S**poofing: forged client IP to dodge limits                             | Limiter keys on `cf-connecting-ip`, which Cloudflare sets; `x-forwarded-for` is ignored (unit-tested)                                        | Low                                                                                       |
| 3   | **T**ampering: replay a captured request                                   | HTTPS only. No nonce or timestamp, so a captured request can be replayed                                                                     | **Accepted.** Replaying a `playing` event only re-sets display state. See ADR 0005        |
| 4   | **T**ampering: malicious payload (XSS, javascript: URLs, oversized fields) | All strings length-capped; only credential-free `https:` URLs survive; responses are JSON with `nosniff` and a locked-down CSP               | Consumers must still escape output when rendering                                         |
| 5   | **R**epudiation: no record of who did what                                 | Request IDs and structured logs (method, path, status, duration)                                                                             | Single shared secret means no per-player identity                                         |
| 6   | **I**nformation disclosure: secrets in logs                                | Logger never records headers or bodies; query strings are dropped from `path` (tested)                                                       | Low                                                                                       |
| 7   | **I**nformation disclosure: private reads cached publicly                  | With `PROXY_SECRET`, responses are `private, no-store` and bypass the shared cache (tested)                                                  | Low                                                                                       |
| 8   | **I**nformation disclosure: config probing                                 | Authentication runs before binding checks. `/ready` reveals only `ok/missing/error` per check                                                | Readiness is unauthenticated by design for monitors                                       |
| 9   | **I**nformation disclosure: error internals                                | Global error boundary returns a generic `500` plus request ID (tested)                                                                       | Low                                                                                       |
| 10  | **D**enial of service: request flood                                       | Native per-IP rate limiting; body capped at 16 KiB (bytes); cheap liveness path                                                              | Volumetric attacks are Cloudflare's job. The limiter fails **open** if its backend errors |
| 11  | **D**enial of service: cache or storage corruption                         | Cache entries are shape-checked; stored state is normalized on read                                                                          | Low                                                                                       |
| 12  | **E**levation of privilege: cross-origin abuse                             | Strict origin parsing; wildcard origins only match subdomains; `ALLOWED_ORIGIN` can be locked down                                           | CORS is not an access control for non-browser clients                                     |
| 13  | Supply chain: malicious dependency or action                               | Lockfile committed; Dependabot; dependency-review on PRs; CodeQL; GitHub Actions pinned to commit SHAs; least-privilege workflow permissions | Transitive dependency risk is never zero                                                  |

## Accepted risks

- **Public by default.** Anyone who knows the URL can read the current and last track. Set `PROXY_SECRET` if that is not
  acceptable, and note a browser-side widget cannot keep that secret.
- **One shared secret, no per-player identity or revocation granularity.**
- **Replay.** See threat 3.
- **Rate limiter fails open** when its binding errors, favouring availability.

## Reviewing changes

Any change touching `auth.ts`, `cors.ts`, `sanitize.ts`, `validate.ts`, response headers, or caching needs a security-minded
review (see `.github/CODEOWNERS`) and a new or updated test for the behaviour it changes.
