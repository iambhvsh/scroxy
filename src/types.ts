export interface Env {
  SCROXY_DO?: DurableObjectNamespace;
  WEBHOOK_SECRET?: string;
  PROXY_SECRET?: string;
  ALLOWED_ORIGIN?: string;
  CACHE_TTL_SECONDS?: string;
  NOW_PLAYING_TTL_SECONDS?: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SECONDS?: string;
  RATE_LIMITER?: RateLimit;
  ENVIRONMENT?: string;
  LOG_LEVEL?: string;
}

export type ScrobbleEvent = 'playing' | 'scrobble' | 'paused' | 'stopped';

export interface Track {
  name: string;
  artist: string;
  album: string;
  date: string;
  url: string;
  artworkUrl: string;
  isLive: boolean;
}

export interface Activity {
  nowPlaying: Track | null;
  lastPlayed: Track | null;
}

export interface LiveTrack extends Track {
  expiresAt: number;
}

export interface StoredState {
  nowPlaying: LiveTrack | null;
  lastPlayed: Track | null;
}

export interface TrackRef {
  name: string;
  artist: string;
}

export interface WebhookInput {
  event: ScrobbleEvent;
  track?: Track;
  trackRef?: TrackRef;
  durationSec?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  headers: Record<string, string>;
  retryAfter: number;
  /** True when the limiter backend failed and the request was allowed anyway (fail-open). */
  degraded?: boolean;
}
