import { parsePositiveInt } from './sanitize.ts';
import type { Env, RateLimitResult } from './types.ts';

const DEFAULT_MAX = 60;
const DEFAULT_WINDOW_SEC = 60;

interface DoRateLimitResponse {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfter: number;
}

function getClientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip')?.trim() || 'anonymous';
}

/** Per-IP rate limit using the native binding or the Durable Object. */
export async function checkRateLimit(request: Request, env: Env): Promise<RateLimitResult> {
  const limit = parsePositiveInt(env.RATE_LIMIT_MAX, DEFAULT_MAX);
  const windowSec = parsePositiveInt(env.RATE_LIMIT_WINDOW_SECONDS, DEFAULT_WINDOW_SEC);
  const now = Date.now();
  const bucket = Math.floor(now / (windowSec * 1000));
  const resetAt = (bucket + 1) * windowSec;
  const retryAfter = Math.max(1, resetAt - Math.floor(now / 1000));
  const ip = getClientIp(request);

  if (env.RATE_LIMITER) {
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    const headers: Record<string, string> = {
      'X-RateLimit-Limit': String(limit),
      'X-RateLimit-Reset': String(resetAt),
    };
    if (!success) headers['X-RateLimit-Remaining'] = '0';
    return { allowed: success, retryAfter, headers };
  }

  if (env.SCROXY_DO) {
    const stub = env.SCROXY_DO.get(env.SCROXY_DO.idFromName('default'));
    const res = await stub.fetch('https://scroxy.internal/rate-limit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: ip, limit, windowSec }),
    });
    if (!res.ok) throw new Error(`Rate-limit DO returned ${res.status}`);
    const data = (await res.json()) as DoRateLimitResponse;
    return {
      allowed: data.allowed,
      retryAfter: data.retryAfter,
      headers: {
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Remaining': String(data.remaining),
        'X-RateLimit-Reset': String(data.resetAt),
      },
    };
  }

  return {
    allowed: true,
    retryAfter,
    headers: {
      'X-RateLimit-Limit': String(limit),
      'X-RateLimit-Remaining': String(limit),
      'X-RateLimit-Reset': String(resetAt),
    },
  };
}
