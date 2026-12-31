import { readText, sanitizeDate } from './sanitize.ts';
import type { Track, WebhookInput } from './types.ts';

const MAX_LASTFM_BATCH = 50;

export type LastFmMethod =
  | 'track.updatenowplaying'
  | 'track.scrobble'
  | 'track.love'
  | 'track.unlove'
  | 'auth.getmobilesession'
  | 'auth.getsession'
  | 'user.getinfo';

export interface LastFmEvent extends WebhookInput {
  event: 'playing' | 'scrobble';
  track: Track;
}

export interface LastFmText {
  '#text': string;
  corrected: '0';
}

export interface LastFmNowPlayingResponse {
  nowplaying: {
    track: LastFmText;
    artist: LastFmText;
    album: LastFmText;
  };
}

export interface LastFmScrobbleItem {
  track: LastFmText;
  artist: LastFmText;
  album: LastFmText;
  timestamp: string;
  ignoredMessage: { '#text': string; code: '0' };
}

export interface LastFmScrobbleResponse {
  scrobbles: {
    '@attr': { accepted: number; ignored: 0 };
    scrobble: LastFmScrobbleItem | LastFmScrobbleItem[];
  };
}

export interface LastFmSessionResponse {
  session: {
    name: string;
    key: string;
    subscriber: 0;
  };
}

export interface LastFmUserResponse {
  user: {
    name: string;
    realname: string;
    url: string;
    playcount: string;
    subscriber: string;
  };
}

export interface LastFmErrorResponse {
  error: number;
  message: string;
}

export function readLastFmMethod(params: URLSearchParams): LastFmMethod | null {
  const method = params.get('method')?.trim().toLowerCase() ?? '';
  switch (method) {
    case 'track.updatenowplaying':
    case 'track.scrobble':
    case 'track.love':
    case 'track.unlove':
    case 'auth.getmobilesession':
    case 'auth.getsession':
    case 'user.getinfo':
      return method;
    default:
      return null;
  }
}

function parseDurationSec(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const num = Number(raw.trim());
  return Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
}

function buildScrobble(
  params: URLSearchParams,
  suffix: string,
  nowIso: string
): { event: LastFmEvent; ts: number } | null {
  const name = readText(params.get(`track${suffix}`));
  const artist = readText(params.get(`artist${suffix}`));
  if (!name || !artist) return null;

  const rawTs = params.get(`timestamp${suffix}`);
  const ts = rawTs && /^\d+$/.test(rawTs.trim()) ? Number(rawTs.trim()) : 0;
  return {
    ts,
    event: {
      event: 'scrobble',
      track: {
        name,
        artist,
        album: readText(params.get(`album${suffix}`)),
        date: sanitizeDate(rawTs, nowIso),
        url: '',
        artworkUrl: '',
        isLive: false,
      },
      durationSec: parseDurationSec(params.get(`duration${suffix}`)),
    },
  };
}

/** Merge query string and form body parameters; body values win. */
export function parseLastFmParams(url: URL, rawBody: string): URLSearchParams {
  const merged = new URLSearchParams(url.search);
  const trimmed = rawBody.trim();
  if (trimmed) {
    for (const [key, value] of new URLSearchParams(trimmed).entries()) {
      merged.set(key, value);
    }
  }
  return merged;
}

export function parseLastFmNowPlaying(params: URLSearchParams): LastFmEvent | null {
  const name = readText(params.get('track'));
  const artist = readText(params.get('artist'));
  if (!name || !artist) return null;

  return {
    event: 'playing',
    track: {
      name,
      artist,
      album: readText(params.get('album')),
      date: '',
      url: '',
      artworkUrl: '',
      isLive: true,
    },
    durationSec: parseDurationSec(params.get('duration')),
  };
}

/** Parse single or indexed `track.scrobble` entries sorted oldest-first. */
export function parseLastFmScrobbles(
  params: URLSearchParams,
  nowIso = new Date().toISOString()
): LastFmEvent[] {
  const indices = new Set<number>();
  for (const key of params.keys()) {
    const match = /^(?:track|artist)\[(\d+)\]$/.exec(key);
    if (!match?.[1]) continue;
    const idx = Number(match[1]);
    if (Number.isInteger(idx) && idx >= 0 && idx < MAX_LASTFM_BATCH) indices.add(idx);
  }

  const suffixes = indices.size === 0 ? [''] : [...indices].sort((a, b) => a - b).map((i) => `[${i}]`);
  const parsed: { event: LastFmEvent; ts: number }[] = [];

  for (const suffix of suffixes) {
    const entry = buildScrobble(params, suffix, nowIso);
    if (entry) parsed.push(entry);
  }

  parsed.sort((a, b) => a.ts - b.ts);
  return parsed.map((entry) => entry.event);
}

function lfmText(value: string): LastFmText {
  return { '#text': value, corrected: '0' };
}

export function buildLastFmNowPlayingResponse(event: LastFmEvent): LastFmNowPlayingResponse {
  return {
    nowplaying: {
      track: lfmText(event.track.name),
      artist: lfmText(event.track.artist),
      album: lfmText(event.track.album),
    },
  };
}

export function buildLastFmScrobbleResponse(events: readonly LastFmEvent[]): LastFmScrobbleResponse {
  const scrobbles: LastFmScrobbleItem[] = events.map((entry) => ({
    track: lfmText(entry.track.name),
    artist: lfmText(entry.track.artist),
    album: lfmText(entry.track.album),
    timestamp: entry.track.date ? String(Math.floor(Date.parse(entry.track.date) / 1000)) : '0',
    ignoredMessage: { '#text': '', code: '0' },
  }));

  const first = scrobbles[0];
  return {
    scrobbles: {
      '@attr': { accepted: events.length, ignored: 0 },
      scrobble: scrobbles.length === 1 && first ? first : scrobbles,
    },
  };
}
