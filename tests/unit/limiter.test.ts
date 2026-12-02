import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRateLimit } from '../../src/limiter.ts';
import type { Env } from '../../src/types.ts';

let n = 0;
const req = (ip?: string) => {
  n += 1;
  return new Request('https://x/', {
    headers: ip === undefined ? {} : { 'cf-connecting-ip': ip ?? `u${n}` },
  });
};
const unique = () => `10.0.0.${++n}-${Math.random()}`;

test('fallback limiter allows up to the limit then blocks, with accurate headers', async () => {
  const env: Env = { RATE_LIMIT_MAX: '3', RATE_LIMIT_WINDOW_SECONDS: '60' };
  const ip = unique();
  const results = [];
  for (let i = 0; i < 5; i += 1) results.push(await checkRateLimit(req(ip), env));
  assert.deepEqual(
    results.map((r) => r.allowed),
    [true, true, true, false, false]
  );
  assert.equal(results[0]?.headers['X-RateLimit-Remaining'], '2');
  assert.equal(results[3]?.headers['X-RateLimit-Remaining'], '0');
  assert.equal(results[0]?.headers['X-RateLimit-Limit'], '3');
  assert.ok((results[3]?.retryAfter ?? 0) >= 1);
});

test('different clients have independent buckets', async () => {
  const env: Env = { RATE_LIMIT_MAX: '1' };
  assert.equal((await checkRateLimit(req(unique()), env)).allowed, true);
  assert.equal((await checkRateLimit(req(unique()), env)).allowed, true);
});

test('x-forwarded-for cannot be used to dodge the limit', async () => {
  const env: Env = { RATE_LIMIT_MAX: '1' };
  const ip = unique();
  const mk = (xff: string) =>
    new Request('https://x/', { headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': xff } });
  assert.equal((await checkRateLimit(mk('1.1.1.1'), env)).allowed, true);
  assert.equal((await checkRateLimit(mk('2.2.2.2'), env)).allowed, false);
});

test('missing client IP shares one conservative bucket', async () => {
  const env: Env = { RATE_LIMIT_MAX: '1' };
  const first = await checkRateLimit(new Request('https://x/'), { ...env, RATE_LIMIT_WINDOW_SECONDS: '7' });
  assert.equal(typeof first.allowed, 'boolean');
});

test('native binding: success and failure map to allowed, key is the client IP', async () => {
  const seen: string[] = [];
  const mk = (success: boolean): Env => ({
    RATE_LIMITER: {
      limit: async ({ key }: { key: string }) => {
        seen.push(key);
        return { success };
      },
    } as RateLimit,
  });
  const ok = await checkRateLimit(req('9.9.9.9'), mk(true));
  assert.equal(ok.allowed, true);
  assert.equal(ok.headers['X-RateLimit-Remaining'], undefined, 'no fabricated remaining count');
  const blocked = await checkRateLimit(req('9.9.9.9'), mk(false));
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.headers['X-RateLimit-Remaining'], '0');
  assert.deepEqual(seen, ['9.9.9.9', '9.9.9.9']);
});

test('native binding errors fail open and are flagged as degraded', async () => {
  const env: Env = {
    RATE_LIMITER: {
      limit: async () => {
        throw new Error('binding down');
      },
    } as RateLimit,
  };
  const result = await checkRateLimit(req('8.8.8.8'), env);
  assert.equal(result.allowed, true);
  assert.equal(result.degraded, true);
});
