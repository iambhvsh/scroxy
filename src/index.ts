import { isReadAuthorized, isWebhookAuthorized } from './auth.ts';
import { getEdgeCache } from './cache.ts';
import { handleOptions, resolveCors } from './cors.ts';
import { checkRateLimit } from './limiter.ts';
import { parsePositiveInt } from './sanitize.ts';
import { createStore } from './store.ts';
import type { Activity, Env } from './types.ts';
import { parseWebhook } from './validate.ts';

export { ScroxyState } from './durable.ts';

const CACHE_NAME = 'scroxy-activity';
const CACHE_KEY_URL = 'https://scroxy-cache.internal/v1/activity';
const DEFAULT_CACHE_TTL = 15;
const MAX_BODY_BYTES = 16_384;

function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string>,
  headOnly = false
): Response {
  return new Response(headOnly ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function readCachedActivity(): Promise<Activity | null> {
  const cache = await getEdgeCache(CACHE_NAME);
  if (!cache) return null;

  try {
    const match = await cache.match(new Request(CACHE_KEY_URL));
    return match ? ((await match.json()) as Activity) : null;
  } catch {
    return null;
  }
}

async function writeCachedActivity(body: Activity, ttlSeconds: number): Promise<void> {
  const cache = await getEdgeCache(CACHE_NAME);
  if (!cache) return;

  try {
    await cache.put(
      new Request(CACHE_KEY_URL),
      jsonResponse(body, 200, {
        'Cache-Control': `public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`,
      })
    );
  } catch {
    // Ignore Cache API errors outside the Workers runtime.
  }
}

async function handleScrobble(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  headers: Record<string, string>
): Promise<Response> {
  if (!env.WEBHOOK_SECRET?.trim()) {
    return jsonResponse({ error: 'WEBHOOK_SECRET is not configured' }, 503, headers);
  }
  if (!(await isWebhookAuthorized(request, env))) {
    return jsonResponse({ error: 'Unauthorized' }, 401, headers);
  }
  if (!env.SCROXY_DO) {
    return jsonResponse({ error: 'SCROXY_DO binding is not configured' }, 503, headers);
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413, headers);
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413, headers);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400, headers);
  }

  const webhook = parseWebhook(parsedBody);
  if (!webhook) {
    return jsonResponse({ error: 'Invalid scrobble payload' }, 400, headers);
  }

  const activity = await createStore(env).applyEvent(webhook);
  if (!env.PROXY_SECRET?.trim()) {
    const ttl = parsePositiveInt(env.CACHE_TTL_SECONDS, DEFAULT_CACHE_TTL);
    ctx.waitUntil(writeCachedActivity(activity, ttl));
  }
  return jsonResponse({ ok: true, ...activity }, 200, headers);
}

async function routeRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method === 'OPTIONS') return handleOptions(request, env);

  const cors = resolveCors(request, env);
  const noStore = { 'Cache-Control': 'no-store', ...cors.headers };

  if (!cors.allowed) {
    return jsonResponse({ error: 'Forbidden' }, 403, noStore);
  }

  const headOnly = request.method === 'HEAD';
  const isRead = request.method === 'GET' || headOnly;
  const { pathname } = new URL(request.url);

  if (isRead && pathname === '/health') {
    if (!env.SCROXY_DO) {
      return jsonResponse({ ok: false, error: 'SCROXY_DO binding is not configured' }, 503, noStore, headOnly);
    }
    return jsonResponse({ ok: true }, 200, noStore, headOnly);
  }

  const rate = await checkRateLimit(request, env);
  if (!rate.allowed) {
    return jsonResponse({ error: 'Rate limit exceeded', rateLimited: true }, 429, {
      ...noStore,
      ...rate.headers,
      'Retry-After': String(rate.retryAfter),
    });
  }

  const rateNoStore = { ...noStore, ...rate.headers };

  if (request.method === 'POST' && (pathname === '/' || pathname === '/scrobble' || pathname === '/webhook')) {
    return handleScrobble(request, env, ctx, rateNoStore);
  }

  if (!isRead) {
    return jsonResponse({ error: 'Method not allowed' }, 405, rateNoStore);
  }

  if (pathname !== '/' && pathname !== '/activity') {
    return jsonResponse({ error: 'Not found' }, 404, rateNoStore, headOnly);
  }

  if (!(await isReadAuthorized(request, env))) {
    return jsonResponse({ error: 'Unauthorized' }, 401, rateNoStore, headOnly);
  }

  if (!env.SCROXY_DO) {
    return jsonResponse({ error: 'SCROXY_DO binding is not configured' }, 503, rateNoStore, headOnly);
  }

  if (env.PROXY_SECRET?.trim()) {
    const activity = await createStore(env).getActivity();
    return jsonResponse(
      activity,
      200,
      { 'Cache-Control': 'private, no-store', ...cors.headers, ...rate.headers },
      headOnly
    );
  }

  const ttl = parsePositiveInt(env.CACHE_TTL_SECONDS, DEFAULT_CACHE_TTL);
  const cached = await readCachedActivity();
  if (cached) {
    return jsonResponse(
      cached,
      200,
      {
        'Cache-Control': `public, max-age=0, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`,
        'X-Cache': 'HIT',
        ...cors.headers,
        ...rate.headers,
      },
      headOnly
    );
  }

  const activity = await createStore(env).getActivity();
  ctx.waitUntil(writeCachedActivity(activity, ttl));
  return jsonResponse(
    activity,
    200,
    {
      'Cache-Control': `public, max-age=0, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`,
      'X-Cache': 'MISS',
      ...cors.headers,
      ...rate.headers,
    },
    headOnly
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await routeRequest(request, env, ctx);
    } catch (err) {
      console.error('Worker error:', err instanceof Error ? err.message : err);
      const cors = resolveCors(request, env);
      return jsonResponse(
        { error: 'Internal server error' },
        500,
        { 'Cache-Control': 'no-store', ...cors.headers }
      );
    }
  },
};
