import { getEdgeCache } from './cache.ts';
import { parsePositiveInt } from './sanitize.ts';
import type { Env, RateLimitResult } from './types.ts';

const CACHE_NAME = 'scroxy-rate-limit';
const DEFAULT_MAX = 60;
const DEFAULT_WINDOW_SEC = 60;
const MAX_LOCAL_COUNTERS = 1000;
const localCounters = new Map<string, { count: number; expiresAt: number }>();

function getClientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip')?.trim() || 'anonymous';
}

async function readCounter(cacheKey: Request, now: number): Promise<number> {
  const cache = await getEdgeCache(CACHE_NAME);
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const value = Number(await cached.text());
        if (Number.isFinite(value) && value >= 0) return value;
      }
    } catch {
      // Cache API is unavailable in local unit tests.
    }
  }

  const entry = localCounters.get(cacheKey.url);
  if (!entry || entry.expiresAt <= now) {
    localCounters.delete(cacheKey.url);
    return 0;
  }
  return entry.count;
}

async function writeCounter(cacheKey: Request, count: number, windowSec: number, now: number): Promise<void> {
  if (localCounters.size > MAX_LOCAL_COUNTERS) localCounters.clear();
  localCounters.set(cacheKey.url, { count, expiresAt: now + windowSec * 1000 });

  const cache = await getEdgeCache(CACHE_NAME);
  if (!cache) return;

  try {
    await cache.put(
      cacheKey,
      new Response(String(count), {
        headers: { 'Cache-Control': `public, max-age=${windowSec}` },
      })
    );
  } catch {
    // Ignore Cache API errors outside the Workers runtime.
  }
}

/**
 * Per-IP rate limit.
 *
 * Production uses the native Rate Limiting binding (atomic, enforced per location). The edge-cache
 * fallback is best-effort only: it is not atomic and is per data center. If the binding itself
 * errors, the limiter fails OPEN (availability over strictness) and reports `degraded`.
 */
export async function checkRateLimit(request: Request, env: Env): Promise<RateLimitResult> {
  const limit = parsePositiveInt(env.RATE_LIMIT_MAX, DEFAULT_MAX);
  const windowSec = parsePositiveInt(env.RATE_LIMIT_WINDOW_SECONDS, DEFAULT_WINDOW_SEC);
  const now = Date.now();
  const bucket = Math.floor(now / (windowSec * 1000));
  const resetAt = (bucket + 1) * windowSec;
  const retryAfter = Math.max(1, resetAt - Math.floor(now / 1000));
  const ip = getClientIp(request);

  if (env.RATE_LIMITER) {
    try {
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      const headers: Record<string, string> = {
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Reset': String(resetAt),
      };
      if (!success) headers['X-RateLimit-Remaining'] = '0';
      return { allowed: success, retryAfter, headers };
    } catch {
      return { allowed: true, retryAfter, headers: {}, degraded: true };
    }
  }

  const cacheKey = new Request(`https://rate-limit.internal/${encodeURIComponent(ip)}/${bucket}`);
  const current = await readCounter(cacheKey, now);
  const next = current + 1;
  const remaining = Math.max(0, limit - next);

  if (current < limit) {
    await writeCounter(cacheKey, next, windowSec, now);
  }

  return {
    allowed: current < limit,
    retryAfter,
    headers: {
      'X-RateLimit-Limit': String(limit),
      'X-RateLimit-Remaining': String(remaining),
      'X-RateLimit-Reset': String(resetAt),
    },
  };
}
