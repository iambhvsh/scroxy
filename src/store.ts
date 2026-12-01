import { parsePositiveInt } from './sanitize.ts';
import type { Activity, Env, StoredState, Track, TrackRef, WebhookInput } from './types.ts';

const DEFAULT_NOW_PLAYING_TTL = 300;
const MIN_NOW_PLAYING_TTL = 60;
const MAX_NOW_PLAYING_TTL = 1800;

const memoryState = new Map<string, StoredState>();
const MEMORY_KEY = 'default';

export interface ScrobbleStore {
  getActivity(now?: number): Promise<Activity>;
  applyEvent(input: WebhookInput, now?: number): Promise<Activity>;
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
  return (
    a.name.toLowerCase() === b.name.toLowerCase() &&
    a.artist.toLowerCase() === b.artist.toLowerCase()
  );
}

function computeExpiry(input: WebhookInput, env: Env, now: number): number {
  const defaultTtl = parsePositiveInt(env.NOW_PLAYING_TTL_SECONDS, DEFAULT_NOW_PLAYING_TTL);
  const rawSec = input.durationSec ? input.durationSec + 30 : defaultTtl;
  const clampedSec = Math.min(MAX_NOW_PLAYING_TTL, Math.max(MIN_NOW_PLAYING_TTL, rawSec));
  return now + clampedSec * 1000;
}

/** Apply a scrobble event to the current state. */
export function applyStateEvent(
  state: StoredState,
  input: WebhookInput,
  env: Env,
  now: number
): StoredState {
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

/** Use the Durable Object in production and in-memory state in tests. */
export function createStore(env: Env): ScrobbleStore {
  if (env.SCROXY_DO) {
    const ns = env.SCROXY_DO;
    return {
      getActivity(): Promise<Activity> {
        return callDurableObject(ns, '/');
      },
      applyEvent(input: WebhookInput): Promise<Activity> {
        return callDurableObject(ns, '/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
      },
    };
  }

  return {
    async getActivity(now = Date.now()): Promise<Activity> {
      const state = memoryState.get(MEMORY_KEY) ?? { nowPlaying: null, lastPlayed: null };
      return toPublicActivity(state, now);
    },

    async applyEvent(input: WebhookInput, now = Date.now()): Promise<Activity> {
      const current = memoryState.get(MEMORY_KEY) ?? { nowPlaying: null, lastPlayed: null };
      const next = applyStateEvent(current, input, env, now);
      memoryState.set(MEMORY_KEY, next);
      return toPublicActivity(next, now);
    },
  };
}
