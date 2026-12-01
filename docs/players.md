# Player Integration

Add `scroxy` webhook support to a music or YouTube client with a single `POST` request. Users only enter their worker URL and `WEBHOOK_SECRET`.

## Request

```text
POST <worker-url>/scrobble
Authorization: Bearer <WEBHOOK_SECRET>
Content-Type: application/json
```

`x-webhook-secret: <WEBHOOK_SECRET>` is also accepted instead of `Authorization`.

## Events

| Event | Aliases | Effect |
| --- | --- | --- |
| `playing` | `now_playing`, `nowPlaying`, `play` | Sets `nowPlaying` (`isLive: true`) with auto-expiry |
| `scrobble` | `played`, `completed`, `finish`, `finished` | Records `lastPlayed` and clears matching `nowPlaying` |
| `paused` | `pause` | Clears `nowPlaying` |
| `stopped` | `stop` | Clears `nowPlaying` |

## Accepted Payload Fields

Send flat JSON or wrap track fields inside `track: { ... }`:

| Field | Accepted Keys | Notes |
| --- | --- | --- |
| Title | `name`, `title`, `track` (string) | Required for `playing` / `scrobble` |
| Artist | `artist`, `artistName`, `author`, `channel`, `uploader`, `artists` (`string[]` or `{ name }[]`) | Required for `playing` / `scrobble` |
| Album | `album`, `albumName` | Optional |
| Artwork | `artworkUrl`, `artwork`, `thumbnailUrl`, `thumbnail`, `coverUrl`, `cover`, `image`, `thumbnails` (`string[]` or `{ url }[]`) | HTTPS only |
| Track URL | `url`, `trackUrl`, `videoUrl`, `link`, `videoId` | HTTPS only; 11-char `videoId` maps to `music.youtube.com` |
| Duration | `durationSec`, `duration`, `durationMs`, `lengthSeconds` | `durationMs` is in milliseconds; all others are in seconds |
| Timestamp | `date`, `timestamp`, `playedAt` | ISO-8601 or Unix epoch; defaults to server time |

## Example (YouTube / Music Client)

```ts
await fetch(`${webhookUrl}/scrobble`, {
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
