import { readText, sanitizeDate, sanitizeUrl } from './sanitize.ts';
import type { ScrobbleEvent, Track, WebhookInput } from './types.ts';

const EVENT_ALIASES: Record<string, ScrobbleEvent> = {
  playing: 'playing',
  now_playing: 'playing',
  nowplaying: 'playing',
  play: 'playing',
  scrobble: 'scrobble',
  played: 'scrobble',
  completed: 'scrobble',
  finish: 'scrobble',
  finished: 'scrobble',
  paused: 'paused',
  pause: 'paused',
  stopped: 'stopped',
  stop: 'stopped',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readArtist(raw: Record<string, unknown>): string {
  const direct = readText(raw.artist ?? raw.artistName ?? raw.author ?? raw.channel ?? raw.uploader);
  if (direct) return direct;

  if (Array.isArray(raw.artists)) {
    const names = raw.artists
      .map((item) => (typeof item === 'string' ? readText(item) : isRecord(item) ? readText(item.name) : ''))
      .filter(Boolean);
    if (names.length) return names.join(', ').slice(0, 300);
  }

  return '';
}

function readArtwork(raw: Record<string, unknown>): string {
  const direct = sanitizeUrl(
    raw.artworkUrl ??
      raw.artwork ??
      raw.thumbnailUrl ??
      raw.thumbnail ??
      raw.coverUrl ??
      raw.cover ??
      raw.image
  );
  if (direct) return direct;

  if (Array.isArray(raw.thumbnails)) {
    for (let i = raw.thumbnails.length - 1; i >= 0; i -= 1) {
      const item = raw.thumbnails[i];
      const url = typeof item === 'string' ? sanitizeUrl(item) : isRecord(item) ? sanitizeUrl(item.url) : '';
      if (url) return url;
    }
  }

  return '';
}

function readTrackUrl(raw: Record<string, unknown>): string {
  const direct = sanitizeUrl(raw.url ?? raw.trackUrl ?? raw.videoUrl ?? raw.link);
  if (direct) return direct;

  const videoId = typeof raw.videoId === 'string' ? raw.videoId.trim() : '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return `https://music.youtube.com/watch?v=${videoId}`;
  }

  return '';
}

function parseDurationSec(raw: Record<string, unknown>, body: Record<string, unknown>): number | undefined {
  const ms = raw.durationMs ?? body.durationMs;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    return Math.round(ms / 1000);
  }
  const sec = raw.durationSec ?? raw.duration ?? raw.lengthSeconds ?? body.durationSec;
  if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
    return Math.round(sec);
  }
  return undefined;
}

function parseTrack(
  raw: Record<string, unknown>,
  body: Record<string, unknown>,
  event: ScrobbleEvent,
  nowIso: string
): Track | null {
  const name = readText(raw.name ?? raw.title ?? (typeof raw.track === 'string' ? raw.track : undefined));
  const artist = readArtist(raw);
  if (!name || !artist) return null;

  const isLive = event === 'playing';
  return {
    name,
    artist,
    album: readText(raw.album ?? raw.albumName),
    date: isLive ? '' : sanitizeDate(raw.date ?? raw.timestamp ?? raw.playedAt ?? body.timestamp, nowIso),
    url: readTrackUrl(raw),
    artworkUrl: readArtwork(raw),
    isLive,
  };
}

/** Parse and validate an incoming webhook payload. */
export function parseWebhook(body: unknown, nowIso = new Date().toISOString()): WebhookInput | null {
  if (!isRecord(body)) return null;

  const rawEvent = typeof body.event === 'string' ? body.event.trim().toLowerCase() : 'scrobble';
  const event = EVENT_ALIASES[rawEvent];
  if (!event) return null;

  const trackSource = isRecord(body.track) ? body.track : body;

  if (event === 'paused' || event === 'stopped') {
    const name = readText(trackSource.name ?? trackSource.title);
    const artist = readArtist(trackSource);
    return name && artist ? { event, trackRef: { name, artist } } : { event };
  }

  const track = parseTrack(trackSource, body, event, nowIso);
  if (!track) return null;

  return { event, track, durationSec: parseDurationSec(trackSource, body) };
}
