# Operations runbook

Audience: whoever is on the hook when scroxy misbehaves. Suggested targets below are **starting points, not measured
results**; tune them after you have a few weeks of real traffic.

## Environments

| Environment | Worker           | Deploy                    | Purpose                                  |
| ----------- | ---------------- | ------------------------- | ---------------------------------------- |
| production  | `scroxy`         | `pnpm run deploy`         | Live traffic                             |
| staging     | `scroxy-staging` | `pnpm run deploy:staging` | Pre-release verification. Separate state |

Each environment has its own Durable Object, secrets, and rate-limit namespace.

## Deploying

Preferred path: GitHub Actions `Deploy` workflow (manual dispatch or a `v*` tag), which re-runs validation, deploys,
then smoke-tests `/v1/ready`. It requires the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets and uses
GitHub **environments** so you can require reviewer approval for `production`.

Manual path: `pnpm run validate && pnpm run deploy`.

Pre-release checklist:

1. `pnpm run validate` is green (lint, types, coverage, OpenAPI, e2e).
2. `CHANGELOG.md` has an entry and the version matches `package.json` and `docs/openapi.yaml` (a test enforces this).
3. Deploy to staging, then check `GET /v1/ready` and send a test scrobble.
4. Deploy to production and repeat the smoke test.

## Rollback

```bash
pnpm exec wrangler deployments list
pnpm exec wrangler rollback <version-id>
```

Rolling back code is safe because state is a single versioned-by-shape JSON document and reads normalize unknown data.
**Durable Object migrations are not rolled back** by a code rollback. Never edit or reorder entries in `migrations`; only
append new tags.

## Monitoring

Observability is enabled in `wrangler.jsonc`, so Workers Logs captures the structured JSON lines.

| Signal              | Where                                   | Suggested alert                                              |
| ------------------- | --------------------------------------- | ------------------------------------------------------------ |
| Availability        | Uptime monitor on `GET /v1/ready`       | Any non-200 for 2 consecutive minutes                        |
| Error rate          | Logs: `msg = "unhandled_error"`         | Any occurrence; page if more than 5 in 5 minutes             |
| Auth failures       | Logs: `msg = "request"`, `status = 401` | Sustained spike (secret guessing or a misconfigured player)  |
| Throttling          | Logs: `status = 429`                    | Sustained 429s from legitimate players means raise the limit |
| Limiter degradation | Logs: `msg = "rate_limiter_degraded"`   | Any occurrence for more than 10 minutes                      |
| Latency             | Workers metrics dashboard               | p95 above 500 ms for 10 minutes                              |

Suggested objectives: 99.9% of `GET /v1/activity` return non-5xx over 30 days; 99.5% of accepted `POST`s are applied.

Every log line is one JSON object with `requestId`, `method`, `path` (no query string), `status`, `durationMs`, and
`environment`. Secrets and request bodies are never logged. To trace a user report, ask for the `X-Request-Id` from the
response and search the logs for it.

## Playbooks

**Players report `401`.** Compare the player's secret with the deployed one. If you rotated the secret, update the players.
Check for a trailing space or newline; the server trims but the client may not send what you think.

**`GET /v1/ready` returns `503`.** Read the `checks` object. `webhookSecret: missing` means run
`wrangler secret put WEBHOOK_SECRET`. `durableObject: missing` means the binding or migration is absent from the deployed
config. `durableObject: error` means the object threw; search logs for `readiness_check_failed`.

**`500` responses.** Take the `requestId` from the body, find the `unhandled_error` log line with that ID, and read
`error.message` and `error.stack`.

**Sustained `429`.** Confirm whether the traffic is legitimate. A single client sending more than the budget is a
misbehaving player. Raise `limit` in `ratelimits` **and** `RATE_LIMIT_MAX` together, then deploy.

**"Now playing" looks stale.** Public reads can lag by `CACHE_TTL_SECONDS` plus the revalidation window. Compare against an
authenticated or `CACHE_TTL_SECONDS=0` read. Tracks also expire by design (see README).

## Secret rotation

1. `pnpm exec wrangler secret put WEBHOOK_SECRET` (use `--env staging` for staging).
2. Update every player. There is a short window where old players receive `401`; scroxy supports one active secret at a time.
3. Verify with a test scrobble.

Rotate immediately if a secret appears in logs, a screenshot, a public repo, or a shared chat.

## Data and disaster recovery

State is ephemeral (current track and last track). There is nothing to back up. If the Durable Object is lost, the next
`playing` event restores normal behaviour and only `lastPlayed` history of one track is gone. The configuration is fully
in the repository, so recovery is "redeploy".

## Capacity

A single Durable Object serves all events. Cloudflare documents a soft limit of roughly 1,000 requests per second per
object; scroxy's rate limit keeps one player far below that. Public reads are served from the edge cache and do not reach
the object.

## Dependency and platform hygiene

Dependabot opens weekly PRs for npm packages and GitHub Actions. Bump `compatibility_date` deliberately: read the Workers
compatibility-date changelog, bump on staging, run `pnpm run test:e2e`, then promote.
