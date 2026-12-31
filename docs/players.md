# Player Integration

Add `scroxy` webhook support to a music or YouTube client with a single `POST` request. Users only enter their worker URL and `WEBHOOK_SECRET`.

## Request

```text
POST <worker-url>/v1/scrobble
Authorization: Bearer <WEBHOOK_SECRET>
Content-Type: application/json
```

`x-webhook-secret: <WEBHOOK_SECRET>` is also accepted instead of `Authorization`. If both are sent, the header wins. The unversioned `/scrobble`, `/webhook` and `/` paths remain supported.

## Reliability tips for client authors

- Send a `playing` event when a track starts and a `scrobble` when it finishes. Events may arrive in either order or at the same instant; scroxy applies each atomically.
- Send `stopped` or `paused` with the track's `name` and `artist` when you can. A late `stopped` for an old track will then never clear a newer one.
- Retry on `5xx` and `429` with backoff, honouring `Retry-After`. Do not retry `400`, `401` or `413`.
- Send a stable `x-request-id` (`[A-Za-z0-9._-]`, up to 64 characters) to correlate your logs with the server's.
- Keep bodies under 16 KiB.

## Events

| Event      | Aliases                                     | Effect                                                |
| ---------- | ------------------------------------------- | ----------------------------------------------------- |
| `playing`  | `now_playing`, `nowPlaying`, `play`         | Sets `nowPlaying` (`isLive: true`) with auto-expiry   |
| `scrobble` | `played`, `completed`, `finish`, `finished` | Records `lastPlayed` and clears matching `nowPlaying` |
| `paused`   | `pause`                                     | Clears `nowPlaying`                                   |
| `stopped`  | `stop`                                      | Clears `nowPlaying`                                   |

## Accepted Payload Fields

Send flat JSON or wrap track fields inside `track: { ... }`:

| Field     | Accepted Keys                                                                                                                | Notes                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Title     | `name`, `title`, `track` (string)                                                                                            | Required for `playing` / `scrobble`                        |
| Artist    | `artist`, `artistName`, `author`, `channel`, `uploader`, `artists` (`string[]` or `{ name }[]`)                              | Required for `playing` / `scrobble`                        |
| Album     | `album`, `albumName`                                                                                                         | Optional                                                   |
| Artwork   | `artworkUrl`, `artwork`, `thumbnailUrl`, `thumbnail`, `coverUrl`, `cover`, `image`, `thumbnails` (`string[]` or `{ url }[]`) | HTTPS only                                                 |
| Track URL | `url`, `trackUrl`, `videoUrl`, `link`, `videoId`                                                                             | HTTPS only; 11-char `videoId` maps to `music.youtube.com`  |
| Duration  | `durationSec`, `duration`, `durationMs`, `lengthSeconds`                                                                     | `durationMs` is in milliseconds; all others are in seconds |
| Timestamp | `date`, `timestamp`, `playedAt`                                                                                              | ISO-8601 or Unix epoch; defaults to server time            |

## Examples

### Kotlin (Android / OkHttp)

```kotlin
val client = OkHttpClient()
val json = """
  {
    "event": "playing",
    "title": "${item.title}",
    "author": "${item.channelName}",
    "album": "${item.albumName}",
    "thumbnail": "${item.thumbnailUrl}",
    "videoId": "${item.videoId}",
    "durationMs": ${item.durationMs}
  }
""".trimIndent()

val request = Request.Builder()
  .url("$webhookUrl/v1/scrobble")
  .addHeader("Authorization", "Bearer $webhookSecret")
  .post(json.toRequestBody("application/json".toMediaType()))
  .build()

client.newCall(request).execute().use { response ->
  // handle response
}
```

### TypeScript / JavaScript

```ts
await fetch(`${webhookUrl}/v1/scrobble`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${webhookSecret}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    event: 'playing',
    title: item.title,
    author: item.channelName,
    album: item.albumName,
    thumbnail: item.thumbnailUrl,
    videoId: item.videoId,
    durationMs: item.durationMs,
  }),
});
```

## ListenBrainz-Compatible Clients

Clients that support a custom ListenBrainz server URL (for example Maloja/Koito-compatible YouTube Music apps) can point directly at `scroxy`:

- **Server URL:** `https://<worker-url>/apis/listenbrainz`
- **Token:** your `WEBHOOK_SECRET` (accepted via `Authorization: Token <WEBHOOK_SECRET>`, `Authorization: Bearer <WEBHOOK_SECRET>`, raw `Authorization: <WEBHOOK_SECRET>`, `x-webhook-secret`, or `?token=<WEBHOOK_SECRET>` on `validate-token` only)

Supported endpoints:

- `GET /apis/listenbrainz/1/validate-token` — validates the token and returns `{ code: 200, message: "Token valid.", valid: true, user_name: "scroxy" }`
- `POST /apis/listenbrainz/1/submit-listens` — accepts `playing_now`, `single`, and `import` payloads

## Last.fm (AudioScrobbler 2.0) Clients

Clients that support a custom Last.fm API endpoint can send `application/x-www-form-urlencoded` `POST` requests to `https://<worker-url>/2.0`, authenticating with `WEBHOOK_SECRET` via `x-webhook-secret`, `Authorization: Bearer <WEBHOOK_SECRET>`, or the `sk` session key parameter (`api_key` is not accepted for authentication).

Supported methods:

- `track.updateNowPlaying` — sets `nowPlaying`
- `track.scrobble` — records `lastPlayed` (supports single or indexed batch up to 50 tracks)
- `track.love` / `track.unlove` — acknowledged with `{}`
- `auth.getMobileSession` / `auth.getSession` — returns a session for `scroxy`
- `user.getInfo` — returns basic profile info for `scroxy`
