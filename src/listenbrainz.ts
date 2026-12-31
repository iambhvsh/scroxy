import { readText, sanitizeDate, sanitizeUrl } from './sanitize.ts';
import type { Track, WebhookInput } from './types.ts';

const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export type ListenType = 'playing_now' | 'single' | 'import';

export interface ListenBrainzEvent extends WebhookInput {
  event: 'playing' | 'scrobble';
  track: Track;
}

export interface ListenBrainzBatch {
  listenType: ListenType;
  events: ListenBrainzEvent[];
}

export interface ListenBrainzTokenResponse {
  code: 200 | 401;
  message: string;
  valid: boolean;
  user_name?: string;
}

export interface ListenBrainzSubmitResponse {
  status: 'ok';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readDurationSec(info: Record<string, unknown>): number | undefined {
  const ms = info.duration_ms ?? info.durationMs;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    return Math.round(ms / 1000);
  }
  const sec = info.duration;
  if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
    return Math.round(sec);
  }
  return undefined;
}

function readTrackUrl(info: Record<string, unknown>): string {
  const direct = sanitizeUrl(info.origin_url ?? info.source_url ?? info.recording_url ?? info.url);
  if (direct) return direct;

  const rawId = info.youtube_id ?? info.video_id ?? info.videoId;
  const videoId = typeof rawId === 'string' ? rawId.trim() : '';
  return YT_ID_RE.test(videoId) ? `https://music.youtube.com/watch?v=${videoId}` : '';
}

function readArtwork(info: Record<string, unknown>): string {
  return sanitizeUrl(info.artwork_url ?? info.cover_url ?? info.thumbnail_url ?? info.artworkUrl);
}

/** Parse a ListenBrainz `submit-listens` payload into oldest-first events. */
export function parseListenBrainz(
  body: unknown,
  nowIso = new Date().toISOString()
): ListenBrainzBatch | null {
  if (!isRecord(body)) return null;

  const rawType = typeof body.listen_type === 'string' ? body.listen_type.trim().toLowerCase() : '';
  if (rawType !== 'playing_now' && rawType !== 'single' && rawType !== 'import') return null;
  if (!Array.isArray(body.payload) || body.payload.length === 0) return null;

  const parsed: { event: ListenBrainzEvent; listenedAt: number }[] = [];

  for (const item of body.payload) {
    if (!isRecord(item) || !isRecord(item.track_metadata)) continue;
    const meta = item.track_metadata;
    const name = readText(meta.track_name);
    const artist = readText(meta.artist_name);
    if (!name || !artist) continue;

    const info = isRecord(meta.additional_info) ? meta.additional_info : {};
    const isLive = rawType === 'playing_now';
    const rawListenedAt = item.listened_at;
    const listenedAt =
      typeof rawListenedAt === 'number' && Number.isFinite(rawListenedAt) && rawListenedAt > 0
        ? rawListenedAt
        : 0;

    parsed.push({
      listenedAt,
      event: {
        event: isLive ? 'playing' : 'scrobble',
        track: {
          name,
          artist,
          album: readText(meta.release_name),
          date: isLive ? '' : sanitizeDate(rawListenedAt, nowIso),
          url: readTrackUrl(info),
          artworkUrl: readArtwork(info),
          isLive,
        },
        durationSec: readDurationSec(info),
      },
    });
  }

  if (parsed.length === 0) return null;

  if (rawType === 'playing_now') {
    const latest = parsed[parsed.length - 1];
    return latest ? { listenType: rawType, events: [latest.event] } : null;
  }

  parsed.sort((a, b) => a.listenedAt - b.listenedAt);
  return { listenType: rawType, events: parsed.map((entry) => entry.event) };
}
