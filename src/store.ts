import { parsePositiveInt } from './sanitize.ts';
import type { Activity, Env, LiveTrack, StoredState, Track, TrackRef, WebhookInput } from './types.ts';

const DEFAULT_NOW_PLAYING_TTL = 300;
const MIN_NOW_PLAYING_TTL = 60;
const MAX_NOW_PLAYING_TTL = 1800;

export interface ScrobbleStore {
  getActivity(): Promise<Activity>;
  applyEvent(input: WebhookInput): Promise<Activity>;
}

export function emptyState(): StoredState {
  return { nowPlaying: null, lastPlayed: null };
}

function isTrack(value: unknown): value is Track {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.name === 'string' && typeof v.artist === 'string';
}

function isLiveTrack(value: unknown): value is LiveTrack {
  return isTrack(value) && typeof (value as unknown as Record<string, unknown>).expiresAt === 'number';
}

/** Coerce whatever storage returns into a valid state. Corrupt or foreign data becomes empty. */
export function normalizeState(raw: unknown): StoredState {
  if (typeof raw !== 'object' || raw === null) return emptyState();
  const v = raw as Record<string, unknown>;
  return {
    nowPlaying: isLiveTrack(v.nowPlaying) ? v.nowPlaying : null,
    lastPlayed: isTrack(v.lastPlayed) ? v.lastPlayed : null,
  };
}

export function toPublicActivity(state: StoredState, now: number): Activity {
  const live = state.nowPlaying;
  const activeLive: Track | null =
    live && live.expiresAt > now
      ? {
          name: live.name,
          artist: live.artist,
          album: live.album,
          date: '',
          url: live.url,
          artworkUrl: live.artworkUrl,
          isLive: true,
        }
      : null;

  return {
    nowPlaying: activeLive,
    lastPlayed: state.lastPlayed,
  };
}

function isSameTrack(a: TrackRef, b: TrackRef): boolean {
  return a.name.toLowerCase() === b.name.toLowerCase() && a.artist.toLowerCase() === b.artist.toLowerCase();
}

function computeExpiry(input: WebhookInput, env: Env, now: number): number {
  const defaultTtl = parsePositiveInt(env.NOW_PLAYING_TTL_SECONDS, DEFAULT_NOW_PLAYING_TTL);
  const rawSec = input.durationSec ? input.durationSec + 30 : defaultTtl;
  const clampedSec = Math.min(MAX_NOW_PLAYING_TTL, Math.max(MIN_NOW_PLAYING_TTL, rawSec));
  return now + clampedSec * 1000;
}

/** Pure state transition: (state, event) -> next state. No I/O, so it is trivially testable. */
export function applyStateEvent(state: StoredState, input: WebhookInput, env: Env, now: number): StoredState {
  const next: StoredState = {
    nowPlaying: state.nowPlaying,
    lastPlayed: state.lastPlayed,
  };

  if (input.event === 'paused' || input.event === 'stopped') {
    if (!input.trackRef || (next.nowPlaying && isSameTrack(next.nowPlaying, input.trackRef))) {
      next.nowPlaying = null;
    }
  } else if (input.event === 'playing' && input.track) {
    next.nowPlaying = {
      ...input.track,
      isLive: true,
      expiresAt: computeExpiry(input, env, now),
    };
  } else if (input.event === 'scrobble' && input.track) {
    next.lastPlayed = { ...input.track, isLive: false };
    if (next.nowPlaying && isSameTrack(next.nowPlaying, input.track)) {
      next.nowPlaying = null;
    }
  }

  return next;
}

async function callDurableObject(
  ns: DurableObjectNamespace,
  path: string,
  init?: RequestInit
): Promise<Activity> {
  const stub = ns.get(ns.idFromName('default'));
  const res = await stub.fetch(`https://scroxy.internal${path}`, init);
  if (!res.ok) {
    throw new Error(`Durable Object returned ${res.status}`);
  }
  return (await res.json()) as Activity;
}

/** Store backed by the `ScroxyState` Durable Object. Callers must check the binding first. */
export function createStore(env: Env): ScrobbleStore {
  const ns = env.SCROXY_DO;
  if (!ns) throw new Error('SCROXY_DO binding is not configured');

  return {
    getActivity: () => callDurableObject(ns, '/'),
    applyEvent: (input) =>
      callDurableObject(ns, '/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
  };
}
