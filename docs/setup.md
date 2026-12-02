# Setup

## 1. Deploy

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler secret put WEBHOOK_SECRET
pnpm run deploy
```

`wrangler.jsonc` uses a SQLite-backed Durable Object (`ScroxyState`) on Cloudflare's free tier. No external database is required.

## 2. Optional Access Control and Rate Limiting

Restrict CORS in `wrangler.jsonc`:

```jsonc
"vars": {
  "ALLOWED_ORIGIN": "https://example.com,https://*.example.com"
}
```

Require `x-proxy-secret` on `GET /`:

```bash
pnpm exec wrangler secret put PROXY_SECRET
```

Rate limiting uses the native `RATE_LIMITER` binding that ships in `wrangler.jsonc` (60 requests per 60 seconds per client IP). If you change the limit or period, change `RATE_LIMIT_MAX` and `RATE_LIMIT_WINDOW_SECONDS` to match (a test enforces this). The binding's `namespace_id` must be unique within your Cloudflare account, so change `1001` if you already use it.

## 3. Send a Scrobble

```bash
curl -X POST https://scroxy.<subdomain>.workers.dev/v1/scrobble \
  -H "Authorization: Bearer <WEBHOOK_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{
    "event": "playing",
    "name": "Track Name",
    "artist": "Artist Name",
    "album": "Album Name",
    "artworkUrl": "https://...",
    "durationSec": 210
  }'
```

Accepted `event` values: `playing`, `scrobble`, `paused`, `stopped`.

## 4. Verify

```bash
curl https://scroxy.<subdomain>.workers.dev/v1/ready      # 200 with all checks "ok"
curl https://scroxy.<subdomain>.workers.dev/v1/activity   # { nowPlaying, lastPlayed }
```

`/v1/ready` returns `503` with per-check detail if `WEBHOOK_SECRET` or the Durable Object is missing. Point your uptime monitor at it.

## 5. Staging (optional)

```bash
pnpm exec wrangler secret put WEBHOOK_SECRET --env staging
pnpm run deploy:staging
```

Staging has its own worker name, Durable Object, and rate-limit namespace, so it never shares state with production.
