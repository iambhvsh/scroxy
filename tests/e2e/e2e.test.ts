import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type RunningWorker, removeDir, startWorker } from './server.ts';

const SECRET = 'e2e-secret';
type Activity = { nowPlaying: { name: string } | null; lastPlayed: { name: string } | null };

const post = (w: RunningWorker, body: unknown, init: RequestInit = {}, path = '/v1/scrobble') =>
  fetch(w.url + path, {
    method: 'POST',
    headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });
const activity = async (w: RunningWorker) => (await (await fetch(`${w.url}/v1/activity`)).json()) as Activity;

describe('real workerd runtime: correctness, concurrency, persistence', () => {
  let worker: RunningWorker;
  let persistDir: string;

  before(async () => {
    worker = await startWorker({ config: 'wrangler.e2e-main.jsonc', vars: { WEBHOOK_SECRET: SECRET } });
    persistDir = worker.persistDir;
  });
  after(async () => {
    await worker.stop();
    removeDir(persistDir);
  });

  test('liveness and readiness against real bindings', async () => {
    assert.deepEqual(await (await fetch(`${worker.url}/health`)).json(), { ok: true });
    const ready = await fetch(`${worker.url}/v1/ready`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { ok: true, checks: { webhookSecret: 'ok', durableObject: 'ok' } });
  });

  test('security headers and request IDs on real responses', async () => {
    const res = await fetch(`${worker.url}/v1/activity`, { headers: { 'x-request-id': 'e2e-trace-1' } });
    assert.equal(res.headers.get('x-request-id'), 'e2e-trace-1');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  });

  test('authentication, validation and size limits', async () => {
    assert.equal((await post(worker, {}, { headers: {} })).status, 401);
    assert.equal((await post(worker, {}, { headers: { authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await post(worker, '{nope')).status, 400);
    assert.equal((await post(worker, { event: 'playing', name: 'no artist' })).status, 400);
    const big = await post(worker, { event: 'playing', name: 'é'.repeat(9000), artist: 'a' });
    assert.equal(big.status, 413);
  });

  test('routing: aliases, HEAD, 404, 405', async () => {
    assert.equal(
      (await post(worker, { event: 'playing', name: 'R', artist: 'X' }, {}, '/webhook')).status,
      200
    );
    assert.equal((await fetch(`${worker.url}/`)).status, 200);
    const head = await fetch(`${worker.url}/v1/activity`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal((await fetch(`${worker.url}/nope`)).status, 404);
    const wrong = await fetch(`${worker.url}/v1/scrobble`);
    assert.equal(wrong.status, 405);
    assert.match(wrong.headers.get('allow') ?? '', /POST/);
  });

  test('REGRESSION: scrobble(A) + playing(B) in parallel never loses an update (60 rounds)', async () => {
    for (let i = 0; i < 60; i += 1) {
      assert.equal((await post(worker, { event: 'playing', name: `A${i}`, artist: 'X' })).status, 200);
      const [a, b] = await Promise.all([
        post(worker, { event: 'scrobble', name: `A${i}`, artist: 'X' }),
        post(worker, { event: 'playing', name: `B${i}`, artist: 'X' }),
      ]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      const state = await activity(worker);
      assert.equal(state.lastPlayed?.name, `A${i}`, `round ${i}: scrobble was lost`);
      assert.equal(state.nowPlaying?.name, `B${i}`, `round ${i}: playing was lost`);
    }
  });

  test('burst: 150 parallel events from distinct tracks all succeed and leave a valid state', async () => {
    const names = Array.from({ length: 150 }, (_, i) => `Burst${i}`);
    const results = await Promise.all(
      names.map((name, i) =>
        post(worker, { event: i % 2 ? 'scrobble' : 'playing', name, artist: 'X', durationSec: 200 })
      )
    );
    assert.deepEqual([...new Set(results.map((r) => r.status))], [200]);
    const state = await activity(worker);
    assert.ok(names.includes(state.nowPlaying?.name ?? ''), 'nowPlaying is one of the sent tracks');
    assert.ok(names.includes(state.lastPlayed?.name ?? ''), 'lastPlayed is one of the sent tracks');
  });

  test('state survives a full restart of the runtime (Durable Object persistence)', async () => {
    await post(worker, { event: 'playing', name: 'Persisted Live', artist: 'X', durationSec: 600 });
    await post(worker, { event: 'scrobble', name: 'Persisted Done', artist: 'X' });
    const before = await activity(worker);

    await worker.stop();
    worker = await startWorker({
      config: 'wrangler.e2e-main.jsonc',
      vars: { WEBHOOK_SECRET: SECRET },
      persistDir,
    });
    const after = await activity(worker);
    assert.equal(after.nowPlaying?.name, before.nowPlaying?.name);
    assert.equal(after.lastPlayed?.name, 'Persisted Done');
  });
});

describe('real workerd runtime: native rate limiting and private reads', () => {
  let worker: RunningWorker;
  before(async () => {
    worker = await startWorker({
      config: 'wrangler.e2e-ratelimit.jsonc',
      vars: { WEBHOOK_SECRET: SECRET, PROXY_SECRET: 'proxy-secret' },
    });
  });
  after(async () => {
    await worker.stop();
    removeDir(worker.persistDir);
  });

  test('PROXY_SECRET gates reads and responses are never cacheable; then the binding returns 429', async () => {
    const statuses: number[] = [];
    const denied = await fetch(`${worker.url}/v1/activity`);
    statuses.push(denied.status);
    assert.equal(denied.status, 401);

    const headers = { 'x-proxy-secret': 'proxy-secret' };
    const allowed = await fetch(`${worker.url}/v1/activity`, { headers });
    statuses.push(allowed.status);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('cache-control'), 'private, no-store');

    // Budget is 5 requests/minute for this client. Two are spent; spend the rest.
    for (let i = 0; i < 3; i += 1)
      statuses.push((await fetch(`${worker.url}/v1/activity`, { headers })).status);
    const blocked = await fetch(`${worker.url}/v1/activity`, { headers });
    assert.equal(blocked.status, 429, `statuses so far: ${statuses}`);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    assert.equal(((await blocked.json()) as { error: string }).error, 'Rate limit exceeded');
  });

  test('liveness probes stay available while the client is rate limited', async () => {
    assert.equal((await fetch(`${worker.url}/health`)).status, 200);
  });
});
