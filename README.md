# scroxy

Webhook-based scrobble server for Cloudflare Workers and Durable Objects. Push track events from any music player and read `nowPlaying` and `lastPlayed` over HTTP.

## Endpoints

- `POST /scrobble` (`POST /webhook`, `POST /`) — Record `playing`, `scrobble`, `paused`, or `stopped` events. Requires `Authorization: Bearer <WEBHOOK_SECRET>` or `x-webhook-secret`.
- `GET /` (`GET /activity`, `HEAD /`) — Returns `{ nowPlaying, lastPlayed }`.
- `GET /health` (`HEAD /health`) — Returns `{ ok: true }`.

### Webhook Payload

```json
{
  "event": "playing",
  "name": "Track Name",
  "artist": "Artist Name",
  "album": "Album Name",
  "url": "https://...",
  "artworkUrl": "https://...",
  "durationSec": 210
}
```

Nested `{ "event": "scrobble", "track": { ... } }` and common player/YouTube fields (`title`, `author`, `channel`, `thumbnail`, `thumbnails`, `videoId`, `durationMs`) are also accepted. See [docs/players.md](docs/players.md) for client integration details.

`playing` expires after `durationSec + 30` (or `NOW_PLAYING_TTL_SECONDS`) if no `stopped` or `scrobble` event arrives.

## Setup

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler secret put WEBHOOK_SECRET
pnpm run deploy
```

### Setup with an Agent

```text
Clone https://github.com/iambhvsh/scroxy, read AGENTS.md and docs/setup.md, install dependencies with pnpm, set WEBHOOK_SECRET, run checks and tests, deploy with wrangler, and verify /health, POST /scrobble, and GET /.
```

## Configuration

Variables in `wrangler.jsonc`:

| Variable | Default | Description |
| --- | --- | --- |
| `ALLOWED_ORIGIN` | `*` | Comma-separated origins (`https://example.com,https://*.example.com`) or `*` |
| `CACHE_TTL_SECONDS` | `15` | Edge cache TTL for public `GET /` responses |
| `NOW_PLAYING_TTL_SECONDS` | `300` | Default `nowPlaying` expiration in seconds |
| `RATE_LIMIT_MAX` | `60` | Requests allowed per IP per window |
| `RATE_LIMIT_WINDOW_SECONDS` | `60` | Rate-limit window in seconds |

Secrets:

- `WEBHOOK_SECRET` — Required for `POST /scrobble`
- `PROXY_SECRET` — Optional `x-proxy-secret` header check on `GET /` (disables public caching)

## Scripts

```bash
pnpm run check   # TypeScript check
pnpm test        # Unit tests
pnpm run dev     # Local Wrangler server
pnpm run deploy  # Deploy to Cloudflare
```

## License

[MIT](LICENSE) — Bhavesh Patil ([@iambhvsh](https://github.com/iambhvsh))
