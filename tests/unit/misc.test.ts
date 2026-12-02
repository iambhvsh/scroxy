import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  invalidateCachedActivity,
  isActivity,
  readCachedActivity,
  writeCachedActivity,
} from '../../src/cache.ts';
import { resolveRequestId, SECURITY_HEADERS, withStandardHeaders } from '../../src/http.ts';
import { createLogger, resolveLogLevel, serializeError } from '../../src/log.ts';

test('isActivity guards cache entries', () => {
  assert.equal(isActivity({ nowPlaying: null, lastPlayed: null }), true);
  assert.equal(isActivity({ nowPlaying: { name: 'a' }, lastPlayed: null }), true);
  for (const bad of [null, 5, 'x', {}, { nowPlaying: 1, lastPlayed: null }, { nowPlaying: null }]) {
    assert.equal(isActivity(bad), false);
  }
});

test('cache helpers never throw when the Cache API is unavailable', async () => {
  // Plain Node has no `caches` global, which mirrors a failing Cache API.
  assert.equal(await readCachedActivity(), null);
  await writeCachedActivity({ nowPlaying: null, lastPlayed: null }, 15);
  await invalidateCachedActivity();
});

test('resolveRequestId reuses safe inbound IDs and replaces unsafe ones', () => {
  const mk = (id?: string) => new Request('https://x/', { headers: id ? { 'x-request-id': id } : {} });
  assert.equal(resolveRequestId(mk('abc-123_X.y')), 'abc-123_X.y');
  for (const bad of ['has space', 'a'.repeat(65), '<script>', 'a/b']) {
    const id = resolveRequestId(mk(bad));
    assert.notEqual(id, bad);
    assert.match(id, /^[0-9a-f-]{36}$/);
  }
  assert.match(resolveRequestId(mk()), /^[0-9a-f-]{36}$/);
});

test('withStandardHeaders stamps security headers and the request ID', () => {
  const res = withStandardHeaders(new Response('x'), 'rid-1');
  assert.equal(res.headers.get('X-Request-Id'), 'rid-1');
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(k), v);
});

test('resolveLogLevel defaults to info for unknown values', () => {
  assert.equal(resolveLogLevel(undefined), 'info');
  assert.equal(resolveLogLevel('nonsense'), 'info');
  assert.equal(resolveLogLevel(' WARN '), 'warn');
  assert.equal(resolveLogLevel('silent'), 'silent');
});

test('logger emits one JSON line per event, honours level, and includes base fields', () => {
  const lines: string[] = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = (l: string) => lines.push(l);
  console.warn = (l: string) => lines.push(l);
  console.error = (l: string) => lines.push(l);
  try {
    const log = createLogger({ LOG_LEVEL: 'warn', ENVIRONMENT: 'test' }, { requestId: 'r1' });
    log.debug('d');
    log.info('i');
    log.warn('w', { a: 1 });
    log.error('e');
    createLogger({ LOG_LEVEL: 'silent' }).error('hidden');
    createLogger({ LOG_LEVEL: 'debug' }).debug('shown');
  } finally {
    Object.assign(console, original);
  }
  const parsed = lines.map((l) => JSON.parse(l));
  assert.deepEqual(
    parsed.map((p) => p.msg),
    ['w', 'e', 'shown']
  );
  assert.equal(parsed[0].requestId, 'r1');
  assert.equal(parsed[0].environment, 'test');
  assert.equal(parsed[0].a, 1);
  assert.match(parsed[0].time, /^\d{4}-\d\d-\d\dT/);
});

test('serializeError handles Error and non-Error values', () => {
  assert.equal(serializeError(new TypeError('boom')).name, 'TypeError');
  assert.deepEqual(serializeError('str'), { message: 'str' });
});
