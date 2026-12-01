# Setup

## 1. Deploy

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler secret put WEBHOOK_SECRET
pnpm run deploy
```

`wrangler.jsonc` uses a SQLite-backed Durable Object (`ScroxyState`) on Cloudflare's free tier—no external database or KV namespace ID is required.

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

For cross-POP rate limiting, add a `ratelimits` binding named `RATE_LIMITER` in `wrangler.jsonc`.

## 3. Send a Scrobble

```bash
curl -X POST https://scroxy.<subdomain>.workers.dev/scrobble \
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
