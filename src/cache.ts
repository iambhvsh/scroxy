import type { Activity } from './types.ts';

const CACHE_NAME = 'scroxy-activity';
const CACHE_KEY_URL = 'https://scroxy-cache.internal/v1/activity';

/** Open a named Cloudflare edge cache, returning null when unavailable. */
export async function getEdgeCache(name: string): Promise<Cache | null> {
  try {
    return await caches.open(name);
  } catch {
    return null;
  }
}

function isTrackOrNull(value: unknown): boolean {
  return value === null || (typeof value === 'object' && value !== null && 'name' in value);
}

/** Runtime guard so a corrupt cache entry is treated as a miss instead of served. */
export function isActivity(value: unknown): value is Activity {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return isTrackOrNull(record.nowPlaying) && isTrackOrNull(record.lastPlayed);
}

export async function readCachedActivity(): Promise<Activity | null> {
  const cache = await getEdgeCache(CACHE_NAME);
  if (!cache) return null;

  try {
    const match = await cache.match(new Request(CACHE_KEY_URL));
    if (!match) return null;
    const body: unknown = await match.json();
    return isActivity(body) ? body : null;
  } catch {
    return null;
  }
}

export async function writeCachedActivity(body: Activity, ttlSeconds: number): Promise<void> {
  const cache = await getEdgeCache(CACHE_NAME);
  if (!cache) return;

  try {
    await cache.put(
      new Request(CACHE_KEY_URL),
      new Response(JSON.stringify(body), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`,
        },
      })
    );
  } catch {
    // Cache API errors must never fail a request.
  }
}

/**
 * Drop the cached activity after a write. Invalidating (rather than writing the POST result)
 * avoids two concurrent writes racing to leave an intermediate state in the cache.
 */
export async function invalidateCachedActivity(): Promise<void> {
  const cache = await getEdgeCache(CACHE_NAME);
  if (!cache) return;

  try {
    await cache.delete(new Request(CACHE_KEY_URL));
  } catch {
    // Cache API errors must never fail a request.
  }
}
