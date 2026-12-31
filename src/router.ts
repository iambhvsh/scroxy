import {
  isLastFmAuthorized,
  isListenBrainzAuthorized,
  isReadAuthorized,
  isWebhookAuthorized,
} from './auth.ts';
import { invalidateCachedActivity, readCachedActivity, writeCachedActivity } from './cache.ts';
import { handleOptions, resolveCors } from './cors.ts';
import { jsonResponse } from './http.ts';
import {
  buildLastFmNowPlayingResponse,
  buildLastFmScrobbleResponse,
  type LastFmErrorResponse,
  type LastFmSessionResponse,
  type LastFmUserResponse,
  parseLastFmNowPlaying,
  parseLastFmParams,
  parseLastFmScrobbles,
  readLastFmMethod,
} from './lastfm.ts';
import { checkRateLimit } from './limiter.ts';
import {
  type ListenBrainzSubmitResponse,
  type ListenBrainzTokenResponse,
  parseListenBrainz,
} from './listenbrainz.ts';
import type { Logger } from './log.ts';
import { parseNonNegativeInt } from './sanitize.ts';
import { createStore } from './store.ts';
import type { Env } from './types.ts';
import { parseWebhook } from './validate.ts';

const DEFAULT_CACHE_TTL = 15;
export const MAX_BODY_BYTES = 16_384;

const BINDING_ERROR = { error: 'SCROXY_DO binding is not configured' };

interface RouteContext {
  request: Request;
  env: Env;
  ctx: ExecutionContext;
  log: Logger;
  headOnly: boolean;
  /** `Cache-Control: no-store` plus CORS plus rate-limit headers. */
  noStore: Record<string, string>;
  corsHeaders: Record<string, string>;
  rateHeaders: Record<string, string>;
}

type Handler = (rc: RouteContext) => Promise<Response>;

interface Route {
  methods: readonly string[];
  handler: Handler;
  /** Exempt from rate limiting (cheap liveness probes only). */
  exemptFromRateLimit?: boolean;
}

function handleHealth(rc: RouteContext): Promise<Response> {
  return Promise.resolve(jsonResponse({ ok: true }, 200, rc.noStore, rc.headOnly));
}

/** Readiness: reports whether the worker can actually serve traffic. Never exposes secret values. */
async function handleReady(rc: RouteContext): Promise<Response> {
  const { env } = rc;
  const checks: Record<string, 'ok' | 'missing' | 'error'> = {
    webhookSecret: env.WEBHOOK_SECRET?.trim() ? 'ok' : 'missing',
    durableObject: 'missing',
  };

  if (env.SCROXY_DO) {
    try {
      await createStore(env).getActivity();
      checks.durableObject = 'ok';
    } catch (err) {
      rc.log.error('readiness_check_failed', { check: 'durableObject', message: String(err) });
      checks.durableObject = 'error';
    }
  }

  const ok = Object.values(checks).every((status) => status === 'ok');
  return jsonResponse({ ok, checks }, ok ? 200 : 503, rc.noStore, rc.headOnly);
}

async function readBoundedBody(request: Request): Promise<string | null> {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) return null;

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) return null;
  return rawText;
}

async function handleScrobble(rc: RouteContext): Promise<Response> {
  const { request, env, ctx } = rc;

  if (!env.WEBHOOK_SECRET?.trim()) {
    return jsonResponse({ error: 'WEBHOOK_SECRET is not configured' }, 503, rc.noStore);
  }
  if (!(await isWebhookAuthorized(request, env))) {
    return jsonResponse({ error: 'Unauthorized' }, 401, rc.noStore);
  }
  if (!env.SCROXY_DO) {
    return jsonResponse(BINDING_ERROR, 503, rc.noStore);
  }

  const rawText = await readBoundedBody(request);
  if (rawText === null) {
    return jsonResponse({ error: 'Payload too large' }, 413, rc.noStore);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400, rc.noStore);
  }

  const webhook = parseWebhook(parsedBody);
  if (!webhook) {
    return jsonResponse({ error: 'Invalid scrobble payload' }, 400, rc.noStore);
  }

  const activity = await createStore(env).applyEvent(webhook);
  rc.log.info('scrobble_applied', { event: webhook.event, protocol: 'webhook' });

  // Invalidate (not rewrite) the edge cache so concurrent writes can never leave a partial state cached.
  ctx.waitUntil(invalidateCachedActivity());
  return jsonResponse({ ok: true, ...activity }, 200, rc.noStore);
}

async function handleListenBrainzValidate(rc: RouteContext): Promise<Response> {
  const { request, env, headOnly } = rc;

  if (!env.WEBHOOK_SECRET?.trim()) {
    return jsonResponse({ error: 'WEBHOOK_SECRET is not configured' }, 503, rc.noStore, headOnly);
  }
  if (!(await isListenBrainzAuthorized(request, env, true))) {
    const auth = request.headers.get('authorization')?.trim() ?? '';
    const scheme = auth ? (/\s/.test(auth) ? (auth.split(/\s+/, 1)[0] ?? 'unknown') : 'raw') : 'none';
    const hasQueryToken = new URL(request.url).searchParams.has('token');
    rc.log.warn('listenbrainz_auth_failed', { scheme, hasQueryToken });
    const body: ListenBrainzTokenResponse = { code: 401, message: 'Token invalid.', valid: false };
    return jsonResponse(body, 401, rc.noStore, headOnly);
  }
  const body: ListenBrainzTokenResponse = {
    code: 200,
    message: 'Token valid.',
    valid: true,
    user_name: 'scroxy',
  };
  return jsonResponse(body, 200, rc.noStore, headOnly);
}

async function handleListenBrainzSubmit(rc: RouteContext): Promise<Response> {
  const { request, env, ctx } = rc;

  if (!env.WEBHOOK_SECRET?.trim()) {
    return jsonResponse({ error: 'WEBHOOK_SECRET is not configured' }, 503, rc.noStore);
  }
  if (!(await isListenBrainzAuthorized(request, env))) {
    return jsonResponse({ error: 'Unauthorized' }, 401, rc.noStore);
  }
  if (!env.SCROXY_DO) {
    return jsonResponse(BINDING_ERROR, 503, rc.noStore);
  }

  const rawText = await readBoundedBody(request);
  if (rawText === null) {
    return jsonResponse({ error: 'Payload too large' }, 413, rc.noStore);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400, rc.noStore);
  }

  const batch = parseListenBrainz(parsedBody);
  if (!batch) {
    return jsonResponse({ error: 'Invalid ListenBrainz payload' }, 400, rc.noStore);
  }

  const store = createStore(env);
  for (const event of batch.events) {
    await store.applyEvent(event);
  }
  rc.log.info('scrobble_applied', {
    event: batch.listenType,
    protocol: 'listenbrainz',
    count: batch.events.length,
  });

  ctx.waitUntil(invalidateCachedActivity());
  const response: ListenBrainzSubmitResponse = { status: 'ok' };
  return jsonResponse(response, 200, rc.noStore);
}

async function handleLastFm(rc: RouteContext): Promise<Response> {
  const { request, env, ctx } = rc;
  const secret = env.WEBHOOK_SECRET?.trim();

  if (!secret) {
    return jsonResponse({ error: 'WEBHOOK_SECRET is not configured' }, 503, rc.noStore);
  }

  const rawText = await readBoundedBody(request);
  if (rawText === null) {
    return jsonResponse({ error: 'Payload too large' }, 413, rc.noStore);
  }

  const params = parseLastFmParams(new URL(request.url), rawText);
  if (!(await isLastFmAuthorized(request, params, env))) {
    const err: LastFmErrorResponse = { error: 9, message: 'Invalid session key' };
    return jsonResponse(err, 401, rc.noStore);
  }

  const method = readLastFmMethod(params);
  if (!method) {
    const err: LastFmErrorResponse = { error: 3, message: 'Invalid method' };
    return jsonResponse(err, 400, rc.noStore);
  }

  if (method === 'auth.getmobilesession' || method === 'auth.getsession') {
    const session: LastFmSessionResponse = { session: { name: 'scroxy', key: secret, subscriber: 0 } };
    return jsonResponse(session, 200, rc.noStore);
  }
  if (method === 'user.getinfo') {
    const user: LastFmUserResponse = {
      user: { name: 'scroxy', realname: 'scroxy', url: '', playcount: '0', subscriber: '0' },
    };
    return jsonResponse(user, 200, rc.noStore);
  }
  if (method === 'track.love' || method === 'track.unlove') {
    return jsonResponse({}, 200, rc.noStore);
  }

  if (!env.SCROXY_DO) {
    return jsonResponse(BINDING_ERROR, 503, rc.noStore);
  }

  const store = createStore(env);
  if (method === 'track.updatenowplaying') {
    const event = parseLastFmNowPlaying(params);
    if (!event) {
      const err: LastFmErrorResponse = { error: 6, message: 'Missing track or artist parameter' };
      return jsonResponse(err, 400, rc.noStore);
    }
    await store.applyEvent(event);
    rc.log.info('scrobble_applied', { event: 'playing', protocol: 'lastfm' });
    ctx.waitUntil(invalidateCachedActivity());
    return jsonResponse(buildLastFmNowPlayingResponse(event), 200, rc.noStore);
  }

  const events = parseLastFmScrobbles(params);
  if (events.length === 0) {
    const err: LastFmErrorResponse = { error: 6, message: 'Missing track or artist parameter' };
    return jsonResponse(err, 400, rc.noStore);
  }
  for (const event of events) {
    await store.applyEvent(event);
  }
  rc.log.info('scrobble_applied', { event: 'scrobble', protocol: 'lastfm', count: events.length });
  ctx.waitUntil(invalidateCachedActivity());
  return jsonResponse(buildLastFmScrobbleResponse(events), 200, rc.noStore);
}

async function handleActivity(rc: RouteContext): Promise<Response> {
  const { request, env, ctx, headOnly } = rc;

  if (!(await isReadAuthorized(request, env))) {
    return jsonResponse({ error: 'Unauthorized' }, 401, rc.noStore, headOnly);
  }
  if (!env.SCROXY_DO) {
    return jsonResponse(BINDING_ERROR, 503, rc.noStore, headOnly);
  }

  const store = createStore(env);
  const privateRead = Boolean(env.PROXY_SECRET?.trim());
  const ttl = parseNonNegativeInt(env.CACHE_TTL_SECONDS, DEFAULT_CACHE_TTL);

  // Authenticated reads and ttl=0 are never stored in or served from any shared cache.
  if (privateRead || ttl === 0) {
    const activity = await store.getActivity();
    return jsonResponse(
      activity,
      200,
      {
        'Cache-Control': privateRead ? 'private, no-store' : 'no-store',
        'X-Cache': 'BYPASS',
        ...rc.corsHeaders,
        ...rc.rateHeaders,
      },
      headOnly
    );
  }

  const publicHeaders = (cache: 'HIT' | 'MISS'): Record<string, string> => ({
    'Cache-Control': `public, max-age=0, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`,
    'X-Cache': cache,
    ...rc.corsHeaders,
    ...rc.rateHeaders,
  });

  const cached = await readCachedActivity();
  if (cached) return jsonResponse(cached, 200, publicHeaders('HIT'), headOnly);

  const activity = await store.getActivity();
  ctx.waitUntil(writeCachedActivity(activity, ttl));
  return jsonResponse(activity, 200, publicHeaders('MISS'), headOnly);
}

const READ = ['GET', 'HEAD'] as const;
const WRITE = ['POST'] as const;

/** Every public path. `/v1/*` is the stable contract; unversioned paths are permanent aliases. */
const ROUTES = new Map<string, Route>([
  ['/health', { methods: READ, handler: handleHealth, exemptFromRateLimit: true }],
  ['/v1/health', { methods: READ, handler: handleHealth, exemptFromRateLimit: true }],
  ['/ready', { methods: READ, handler: handleReady }],
  ['/v1/ready', { methods: READ, handler: handleReady }],
  ['/activity', { methods: READ, handler: handleActivity }],
  ['/v1/activity', { methods: READ, handler: handleActivity }],
  ['/scrobble', { methods: WRITE, handler: handleScrobble }],
  ['/webhook', { methods: WRITE, handler: handleScrobble }],
  ['/v1/scrobble', { methods: WRITE, handler: handleScrobble }],
  ['/apis/listenbrainz/1/validate-token', { methods: READ, handler: handleListenBrainzValidate }],
  ['/apis/listenbrainz/1/submit-listens', { methods: WRITE, handler: handleListenBrainzSubmit }],
  ['/2.0', { methods: WRITE, handler: handleLastFm }],
]);

/** All public paths, for contract tests. */
export const ROUTE_PATHS: readonly string[] = ['/', ...ROUTES.keys()];

/** `/` is GET (activity) and POST (scrobble) at once, so it is resolved separately. */
function resolveRoute(method: string, pathname: string): { route: Route | null; allow: readonly string[] } {
  if (pathname === '/') {
    const route: Route =
      method === 'POST'
        ? { methods: WRITE, handler: handleScrobble }
        : { methods: READ, handler: handleActivity };
    return { route: route.methods.includes(method) ? route : null, allow: ['GET', 'HEAD', 'POST'] };
  }
  const route = ROUTES.get(pathname);
  if (!route) return { route: null, allow: [] };
  return { route: route.methods.includes(method) ? route : null, allow: route.methods };
}

export async function routeRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  log: Logger
): Promise<Response> {
  if (request.method === 'OPTIONS') return handleOptions(request, env);

  const cors = resolveCors(request, env);
  const noStoreBase = { 'Cache-Control': 'no-store', ...cors.headers };
  if (!cors.allowed) return jsonResponse({ error: 'Forbidden' }, 403, noStoreBase);

  const headOnly = request.method === 'HEAD';
  const { pathname } = new URL(request.url);
  const { route, allow } = resolveRoute(request.method, pathname);

  const base = {
    request,
    env,
    ctx,
    log,
    headOnly,
    corsHeaders: cors.headers,
    rateHeaders: {} as Record<string, string>,
    noStore: noStoreBase,
  };

  if (route?.exemptFromRateLimit) return route.handler(base);

  const rate = await checkRateLimit(request, env);
  if (rate.degraded) log.warn('rate_limiter_degraded');
  if (!rate.allowed) {
    return jsonResponse({ error: 'Rate limit exceeded', rateLimited: true }, 429, {
      ...noStoreBase,
      ...rate.headers,
      'Retry-After': String(rate.retryAfter),
    });
  }

  const rc: RouteContext = {
    ...base,
    rateHeaders: rate.headers,
    noStore: { ...noStoreBase, ...rate.headers },
  };

  if (route) return route.handler(rc);

  if (allow.length > 0) {
    return jsonResponse({ error: 'Method not allowed' }, 405, {
      ...rc.noStore,
      Allow: [...allow, 'OPTIONS'].join(', '),
    });
  }
  return jsonResponse({ error: 'Not found' }, 404, rc.noStore, headOnly);
}
