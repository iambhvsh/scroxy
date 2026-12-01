import assert from 'node:assert/strict';
import test from 'node:test';
import { ScroxyState } from '../src/durable.ts';
import worker from '../src/index.ts';
import type { Activity, Env } from '../src/types.ts';

function createCtx(): ExecutionContext {
  return {
    waitUntil() {},
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
}

function createMockDurableNamespace(env: Env, delayMs = 0): DurableObjectNamespace {
  const data = new Map<string, unknown>();
  const wait = () => (delayMs > 0 ? new Promise((resolve) => setTimeout(resolve, delayMs)) : Promise.resolve());

  const storage = {
    async get<T>(key: string): Promise<T | undefined> {
      await wait();
      return data.get(key) as T | undefined;
    },
    async put(key: string, value: unknown): Promise<void> {
      await wait();
      data.set(key, value);
    },
  } as unknown as DurableObjectStorage;

  const instance = new ScroxyState({ storage } as DurableObjectState, env);
  let queue: Promise<Response> = Promise.resolve(new Response(null, { status: 200 }));

  return {
    idFromName(name: string) {
      return { toString: () => name } as DurableObjectId;
    },
    get() {
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const run = queue.then(() => instance.fetch(new Request(input, init)));
          queue = run.catch(() => new Response(null, { status: 500 }));
          return run;
        },
      } as unknown as DurableObjectStub;
    },
  } as unknown as DurableObjectNamespace;
}

function callWorker(url: string, init: RequestInit = {}, env: Env = {}): Promise<Response> {
  return worker.fetch(new Request(url, init), env, createCtx());
}

test('health, HEAD, 404, 405, and 503 responses', async () => {
  const unreadyHealth = await callWorker('https://scroxy.example/health');
  assert.equal(unreadyHealth.status, 503);

  const missingBinding = await callWorker('https://scroxy.example/');
  assert.equal(missingBinding.status, 503);

  const env: Env = {};
  env.SCROXY_DO = createMockDurableNamespace(env);

  const health = await callWorker('https://scroxy.example/health', {}, env);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const head = await callWorker('https://scroxy.example/', { method: 'HEAD' }, env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');

  const missing = await callWorker('https://scroxy.example/unknown', {}, env);
  assert.equal(missing.status, 404);

  const method = await callWorker('https://scroxy.example/', { method: 'DELETE' }, env);
  assert.equal(method.status, 405);
});

test('strict CORS allows exact/wildcard subdomains and blocks others without Referer fallback', async () => {
  const env: Env = { ALLOWED_ORIGIN: 'https://example.com,https://*.example.com' };

  const preflight = await callWorker(
    'https://scroxy.example/scrobble',
    { method: 'OPTIONS', headers: { origin: 'https://sub.example.com' } },
    env
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://sub.example.com');

  const blocked = await callWorker(
    'https://scroxy.example/',
    { headers: { origin: 'https://evil.com', referer: 'https://example.com/' } },
    env
  );
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
});

test('webhook enforces auth before binding check, UTF-8 byte limits, and valid JSON', async () => {
  const unconfigured = await callWorker('https://scroxy.example/scrobble', { method: 'POST' });
  assert.equal(unconfigured.status, 503);

  const env: Env = { WEBHOOK_SECRET: 'top-secret' };
  const unauthorized = await callWorker(
    'https://scroxy.example/scrobble',
    { method: 'POST', body: JSON.stringify({ event: 'playing', name: 'Song', artist: 'Artist' }) },
    env
  );
  assert.equal(unauthorized.status, 401);

  const noDo = await callWorker(
    'https://scroxy.example/scrobble',
    {
      method: 'POST',
      headers: { authorization: 'Bearer top-secret' },
      body: JSON.stringify({ event: 'playing', name: 'Song', artist: 'Artist' }),
    },
    env
  );
  assert.equal(noDo.status, 503);

  env.SCROXY_DO = createMockDurableNamespace(env);

  const multibyte = JSON.stringify({ event: 'playing', name: '🎵'.repeat(5000), artist: 'Artist' });
  const tooLarge = await callWorker(
    'https://scroxy.example/scrobble',
    { method: 'POST', headers: { authorization: 'Bearer top-secret' }, body: multibyte },
    env
  );
  assert.equal(tooLarge.status, 413);
});

test('Durable Object preserves scrobble and playing under concurrent events with async storage', async () => {
  const env: Env = { WEBHOOK_SECRET: 'top-secret', PROXY_SECRET: 'read-secret' };
  env.SCROXY_DO = createMockDurableNamespace(env, 10);

  await Promise.all([
    callWorker(
      'https://scroxy.example/scrobble',
      {
        method: 'POST',
        headers: { 'x-webhook-secret': 'top-secret' },
        body: JSON.stringify({ event: 'scrobble', name: 'Song A', artist: 'Artist A' }),
      },
      env
    ),
    callWorker(
      'https://scroxy.example/scrobble',
      {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
        body: JSON.stringify({ event: 'playing', name: 'Song B', artist: 'Artist B', durationSec: 12000 }),
      },
      env
    ),
  ]);

  const deniedRead = await callWorker('https://scroxy.example/', {}, env);
  assert.equal(deniedRead.status, 401);

  const readRes = await callWorker(
    'https://scroxy.example/',
    { headers: { 'x-proxy-secret': 'read-secret' } },
    env
  );
  assert.equal(readRes.status, 200);
  assert.equal(readRes.headers.get('cache-control'), 'private, no-store');
  const readBody = (await readRes.json()) as Activity;
  assert.equal(readBody.lastPlayed?.name, 'Song A');
  assert.equal(readBody.nowPlaying?.name, 'Song B');

  const staleStop = await callWorker(
    'https://scroxy.example/scrobble',
    {
      method: 'POST',
      headers: { authorization: 'Bearer top-secret' },
      body: JSON.stringify({ event: 'paused', name: 'Song A', artist: 'Artist A' }),
    },
    env
  );
  assert.equal(((await staleStop.json()) as Activity).nowPlaying?.name, 'Song B');

  const matchingStop = await callWorker(
    'https://scroxy.example/scrobble',
    {
      method: 'POST',
      headers: { authorization: 'Bearer top-secret' },
      body: JSON.stringify({ event: 'stopped', name: 'Song B', artist: 'Artist B' }),
    },
    env
  );
  assert.equal(((await matchingStop.json()) as Activity).nowPlaying, null);
});

test('accepts YouTube client fields and returns 500 JSON on storage failure', async () => {
  const env: Env = { WEBHOOK_SECRET: 'top-secret' };
  env.SCROXY_DO = createMockDurableNamespace(env);

  const res = await callWorker(
    'https://scroxy.example/scrobble',
    {
      method: 'POST',
      headers: { authorization: 'Bearer top-secret' },
      body: JSON.stringify({
        event: 'now_playing',
        title: 'Starlight',
        artists: [{ name: 'Muse' }],
        thumbnails: [{ url: 'https://i.ytimg.com/vi/Pgum6OT_VH8/hqdefault.jpg' }],
        videoId: 'Pgum6OT_VH8',
        durationMs: 240000,
      }),
    },
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as Activity;
  assert.equal(body.nowPlaying?.artworkUrl, 'https://i.ytimg.com/vi/Pgum6OT_VH8/hqdefault.jpg');
  assert.equal(body.nowPlaying?.url, 'https://music.youtube.com/watch?v=Pgum6OT_VH8');

  const brokenEnv: Env = {
    SCROXY_DO: {
      idFromName: () => ({}) as DurableObjectId,
      get: () =>
        ({
          fetch: async () => {
            throw new Error('storage down');
          },
        }) as unknown as DurableObjectStub,
    } as unknown as DurableObjectNamespace,
  };
  const errRes = await callWorker('https://scroxy.example/', {}, brokenEnv);
  assert.equal(errRes.status, 500);
  assert.deepEqual(await errRes.json(), { error: 'Internal server error' });
});

test('enforces rate limit without x-forwarded-for spoofing', async () => {
  const env: Env = { RATE_LIMIT_MAX: '1' };
  env.SCROXY_DO = createMockDurableNamespace(env);

  const first = await callWorker(
    'https://scroxy.example/',
    { headers: { 'cf-connecting-ip': '198.51.100.10' } },
    env
  );
  assert.equal(first.status, 200);

  const spoofed = await callWorker(
    'https://scroxy.example/',
    { headers: { 'cf-connecting-ip': '198.51.100.10', 'x-forwarded-for': '203.0.113.99' } },
    env
  );
  assert.equal(spoofed.status, 429);
  assert.ok(spoofed.headers.get('retry-after'));
});
