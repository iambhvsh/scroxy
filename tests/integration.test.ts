import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Env } from '../src/types.ts';
import { call, createDurableNamespace, createEnv, read, SECRET, send } from './helpers.ts';

const PLAYING = { event: 'playing', name: 'Song A', artist: 'Artist', durationSec: 200 };

test('liveness: /health and /v1/health are open, uncached, and exempt from rate limiting', async () => {
  const env = createEnv({ RATE_LIMIT_MAX: '1' });
  for (const path of ['/health', '/v1/health', '/health', '/health']) {
    const res = await call(env, { path, ip: 'same-ip' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  }
});

test('every response carries security headers and a request ID', async () => {
  const env = createEnv();
  for (const res of [
    await call(env, { path: '/health' }),
    await call(env, { path: '/nope' }),
    await call(env, { method: 'POST', path: '/scrobble', body: {} }),
  ]) {
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(res.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/);
    assert.ok(res.headers.get('X-Request-Id'));
  }
});

test('a well-formed inbound x-request-id is echoed; a malformed one is replaced', async () => {
  const env = createEnv();
  const good = await call(env, { path: '/health', headers: { 'x-request-id': 'trace-abc_1' } });
  assert.equal(good.headers.get('X-Request-Id'), 'trace-abc_1');
  const bad = await call(env, { path: '/health', headers: { 'x-request-id': 'bad id!' } });
  assert.notEqual(bad.headers.get('X-Request-Id'), 'bad id!');
});

test('POST requires authentication; /v1/scrobble, /webhook and / are equivalent entry points', async () => {
  const env = createEnv();
  const anon = await call(env, { method: 'POST', path: '/scrobble', body: PLAYING });
  assert.equal(anon.status, 401);
  for (const path of ['/scrobble', '/v1/scrobble', '/webhook', '/']) {
    const res = await send(env, PLAYING, path);
    assert.equal(res.status, 200, path);
    assert.equal(((await res.json()) as { ok: boolean }).ok, true);
  }
  const viaHeader = await call(env, {
    method: 'POST',
    path: '/scrobble',
    body: PLAYING,
    headers: { 'x-webhook-secret': SECRET },
  });
  assert.equal(viaHeader.status, 200);
});

test('POST fails closed with 503 when WEBHOOK_SECRET is not configured', async () => {
  const res = await call(createEnv({ WEBHOOK_SECRET: undefined }), {
    method: 'POST',
    body: PLAYING,
    auth: true,
  });
  assert.equal(res.status, 503);
});

test('missing SCROXY_DO binding: authenticated callers get 503, anonymous callers learn nothing', async () => {
  const env = createEnv({ SCROXY_DO: undefined, PROXY_SECRET: 'p' });
  assert.equal((await send(env, PLAYING)).status, 503);
  assert.equal((await call(env, { path: '/activity' })).status, 401, 'auth runs before the binding check');
  assert.equal((await call(env, { path: '/activity', headers: { 'x-proxy-secret': 'p' } })).status, 503);
  assert.equal((await call(createEnv({ SCROXY_DO: undefined }), { path: '/activity' })).status, 503);
});

test('payload validation: bad JSON, bad shape, oversize (bytes, not characters)', async () => {
  const env = createEnv();
  const badJson = await call(env, { method: 'POST', path: '/scrobble', rawBody: '{not json', auth: true });
  assert.equal(badJson.status, 400);
  assert.equal((await send(env, { event: 'explode' })).status, 400);
  assert.equal((await send(env, [1, 2, 3])).status, 400);
  assert.equal((await send(env, { event: 'playing', name: 'only-name' })).status, 400);

  // 9000 two-byte characters = 18,000 bytes, but only 9,000 UTF-16 code units.
  const multibyte = await send(env, { event: 'playing', name: 'é'.repeat(9000), artist: 'a' });
  assert.equal(multibyte.status, 413);
  const declared = await call(env, {
    method: 'POST',
    path: '/scrobble',
    rawBody: '{}',
    auth: true,
    headers: { 'content-length': '999999' },
  });
  assert.equal(declared.status, 413);
});

test('full lifecycle: playing -> scrobble -> stopped', async () => {
  const env = createEnv({ CACHE_TTL_SECONDS: '0' });
  await send(env, PLAYING);
  assert.equal(((await read(env)).nowPlaying as { name: string }).name, 'Song A');

  await send(env, { event: 'scrobble', name: 'Song A', artist: 'Artist', timestamp: 1714557600 });
  const after = await read(env);
  assert.equal(after.nowPlaying, null);
  assert.equal((after.lastPlayed as { date: string }).date, '2024-05-01T10:00:00.000Z');

  await send(env, PLAYING);
  await send(env, { event: 'stopped' });
  assert.equal((await read(env)).nowPlaying, null);
});

test('sanitization: non-https artwork and urls are dropped; credentials never survive', async () => {
  const env = createEnv({ CACHE_TTL_SECONDS: '0' });
  await send(env, {
    ...PLAYING,
    url: 'javascript:alert(1)',
    artworkUrl: 'https://user:pw@evil.example/x.jpg',
  });
  const track = (await read(env)).nowPlaying as { url: string; artworkUrl: string };
  assert.equal(track.url, '');
  assert.equal(track.artworkUrl, '');
});

test('concurrent track-change events lose nothing (scrobble A + playing B in parallel)', async () => {
  const env: Env = { WEBHOOK_SECRET: SECRET, LOG_LEVEL: 'silent', CACHE_TTL_SECONDS: '0' };
  env.SCROXY_DO = createDurableNamespace(env, 5);
  for (let i = 0; i < 15; i += 1) {
    await send(env, { event: 'playing', name: `A${i}`, artist: 'X' });
    await Promise.all([
      send(env, { event: 'scrobble', name: `A${i}`, artist: 'X' }),
      send(env, { event: 'playing', name: `B${i}`, artist: 'X' }),
    ]);
    const state = (await read(env)) as { nowPlaying: { name: string }; lastPlayed: { name: string } };
    assert.equal(state.lastPlayed.name, `A${i}`);
    assert.equal(state.nowPlaying.name, `B${i}`);
  }
});

test('reads: public responses are cacheable, authenticated and ttl=0 responses never are', async () => {
  const pub = await call(createEnv(), { path: '/activity' });
  assert.match(pub.headers.get('Cache-Control') ?? '', /public.*s-maxage=15/);
  assert.equal(pub.headers.get('X-Cache'), 'MISS');

  const priv = createEnv({ PROXY_SECRET: 'p' });
  const denied = await call(priv, { path: '/activity' });
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('Cache-Control'), 'no-store');
  const allowed = await call(priv, { path: '/activity', headers: { 'x-proxy-secret': 'p' } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('Cache-Control'), 'private, no-store');

  const off = await call(createEnv({ CACHE_TTL_SECONDS: '0' }), { path: '/activity' });
  assert.equal(off.headers.get('Cache-Control'), 'no-store');
});

test('HEAD mirrors GET headers with an empty body; unsupported methods get 405 + Allow', async () => {
  const env = createEnv();
  const head = await call(env, { method: 'HEAD', path: '/activity' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');

  const del = await call(env, { method: 'DELETE', path: '/activity' });
  assert.equal(del.status, 405);
  assert.match(del.headers.get('Allow') ?? '', /GET, HEAD, OPTIONS/);
  const getScrobble = await call(env, { path: '/scrobble' });
  assert.equal(getScrobble.status, 405);
  assert.match(getScrobble.headers.get('Allow') ?? '', /POST/);
  assert.equal((await call(env, { method: 'PUT', path: '/' })).status, 405);
  assert.equal((await call(env, { path: '/nope' })).status, 404);
});

test('readiness reports 200 when healthy and 503 with per-check detail otherwise', async () => {
  const ok = await call(createEnv(), { path: '/ready' });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, checks: { webhookSecret: 'ok', durableObject: 'ok' } });

  const bad = await call(createEnv({ SCROXY_DO: undefined, WEBHOOK_SECRET: undefined }), {
    path: '/v1/ready',
  });
  assert.equal(bad.status, 503);
  assert.deepEqual(await bad.json(), {
    ok: false,
    checks: { webhookSecret: 'missing', durableObject: 'missing' },
  });

  const broken = createEnv({
    SCROXY_DO: {
      idFromName: () => 'x',
      get: () => ({
        fetch: async () => {
          throw new Error('boom');
        },
      }),
    } as unknown as DurableObjectNamespace,
  });
  const res = await call(broken, { path: '/ready' });
  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as { checks: { durableObject: string } }).checks.durableObject, 'error');
});

test('rate limiting: 429 with Retry-After once the budget is spent', async () => {
  const env = createEnv({ RATE_LIMIT_MAX: '2' });
  const ip = 'rl-test-ip';
  assert.equal((await call(env, { path: '/activity', ip })).status, 200);
  assert.equal((await call(env, { path: '/activity', ip })).status, 200);
  const blocked = await call(env, { path: '/activity', ip });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('Retry-After')) >= 1);
  assert.equal(blocked.headers.get('X-RateLimit-Remaining'), '0');
});

test('failed authentication attempts also consume rate-limit budget (brute-force protection)', async () => {
  const env = createEnv({ RATE_LIMIT_MAX: '3' });
  const ip = 'brute-force-ip';
  const statuses = [];
  for (let i = 0; i < 5; i += 1) {
    const res = await call(env, {
      method: 'POST',
      path: '/scrobble',
      body: PLAYING,
      headers: { authorization: `Bearer guess-${i}` },
      ip,
    });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
});

test('CORS: disallowed origin is 403; allowed origin is echoed; OPTIONS preflight works', async () => {
  const env = createEnv({ ALLOWED_ORIGIN: 'https://site.example' });
  assert.equal(
    (await call(env, { path: '/activity', headers: { origin: 'https://evil.example' } })).status,
    403
  );
  const ok = await call(env, { path: '/activity', headers: { origin: 'https://site.example' } });
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://site.example');
  const preflight = await call(env, {
    method: 'OPTIONS',
    path: '/scrobble',
    headers: { origin: 'https://site.example' },
  });
  assert.equal(preflight.status, 204);
  assert.ok(preflight.headers.get('X-Request-Id'));
});

test('unexpected failures become JSON 500s with the request ID, never a stack trace or raw error', async () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (l: string) => lines.push(l);
  try {
    const env = createEnv({
      LOG_LEVEL: 'error',
      SCROXY_DO: {
        idFromName: () => 'x',
        get: () => ({
          fetch: async () => {
            throw new Error('storage exploded: secret-internal-detail');
          },
        }),
      } as unknown as DurableObjectNamespace,
    });
    const res = await send(env, PLAYING);
    assert.equal(res.status, 500);
    const body = (await res.json()) as { error: string; requestId: string };
    assert.equal(body.error, 'Internal server error');
    assert.equal(body.requestId, res.headers.get('X-Request-Id'));
    assert.ok(!JSON.stringify(body).includes('secret-internal-detail'));
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.ok(lines.some((l) => l.includes('unhandled_error') && l.includes(body.requestId)));
  } finally {
    console.error = original;
  }
});

test('request logs are structured and never contain secrets or query strings', async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (l: string) => lines.push(l);
  try {
    const env = createEnv({ LOG_LEVEL: 'info', ENVIRONMENT: 'test' });
    await call(env, { method: 'POST', path: '/scrobble?token=leak-me', body: PLAYING, auth: true });
  } finally {
    console.log = original;
  }
  const request = lines.map((l) => JSON.parse(l)).find((l) => l.msg === 'request');
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/scrobble');
  assert.equal(request.status, 200);
  assert.equal(request.environment, 'test');
  assert.equal(typeof request.durationMs, 'number');
  const blob = lines.join('\n');
  assert.ok(!blob.includes(SECRET) && !blob.includes('leak-me'));
});
