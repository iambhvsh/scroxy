import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleOptions, resolveCors } from '../../src/cors.ts';
import type { Env } from '../../src/types.ts';

const req = (origin?: string, method = 'GET') =>
  new Request('https://scroxy.test/', { method, headers: origin ? { origin } : {} });

test('wildcard (default) allows everything and exposes operational headers', () => {
  const { allowed, headers } = resolveCors(req('https://evil.example'), {});
  assert.equal(allowed, true);
  assert.equal(headers['Access-Control-Allow-Origin'], '*');
  assert.match(headers['Access-Control-Expose-Headers'] ?? '', /X-Request-Id/);
});

test('exact origin match is echoed with Vary', () => {
  const env: Env = { ALLOWED_ORIGIN: 'https://site.example' };
  const { allowed, headers } = resolveCors(req('https://site.example'), env);
  assert.equal(allowed, true);
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://site.example');
  assert.equal(headers.Vary, 'Origin');
});

test('non-matching origins are rejected', () => {
  const env: Env = { ALLOWED_ORIGIN: 'https://site.example' };
  assert.equal(resolveCors(req('https://other.example'), env).allowed, false);
  assert.equal(resolveCors(req('http://site.example'), env).allowed, false, 'scheme must match');
  assert.equal(resolveCors(req('https://site.example:8443'), env).allowed, false, 'port must match');
});

test('requests without an Origin header (server-to-server) are allowed but not given ACAO', () => {
  const { allowed, headers } = resolveCors(req(), { ALLOWED_ORIGIN: 'https://site.example' });
  assert.equal(allowed, true);
  assert.equal(headers['Access-Control-Allow-Origin'], undefined);
});

test('wildcard subdomains match subdomains only, never the apex or look-alikes', () => {
  const env: Env = { ALLOWED_ORIGIN: 'https://*.example.com' };
  assert.equal(resolveCors(req('https://a.example.com'), env).allowed, true);
  assert.equal(resolveCors(req('https://a.b.example.com'), env).allowed, true);
  for (const bad of [
    'https://example.com',
    'https://evilexample.com',
    'https://a.example.com.evil.com',
    'http://a.example.com',
    'https://a.example.com:3000',
  ]) {
    assert.equal(resolveCors(req(bad), env).allowed, false, bad);
  }
});

test('wildcard with explicit port requires that port', () => {
  const env: Env = { ALLOWED_ORIGIN: 'http://*.localtest.me:3000' };
  assert.equal(resolveCors(req('http://app.localtest.me:3000'), env).allowed, true);
  assert.equal(resolveCors(req('http://app.localtest.me:4000'), env).allowed, false);
});

test('comma-separated lists and junk entries are handled', () => {
  const env: Env = { ALLOWED_ORIGIN: ' https://a.example , ,not a url, https://b.example ' };
  assert.equal(resolveCors(req('https://a.example'), env).allowed, true);
  assert.equal(resolveCors(req('https://b.example'), env).allowed, true);
  assert.equal(resolveCors(req('https://c.example'), env).allowed, false);
});

test('malformed Origin header is rejected, not thrown on', () => {
  assert.equal(resolveCors(req('null'), { ALLOWED_ORIGIN: 'https://a.example' }).allowed, false);
});

test('OPTIONS: 204 for allowed, 403 for disallowed origins', () => {
  const ok = handleOptions(req('https://a.example', 'OPTIONS'), { ALLOWED_ORIGIN: 'https://a.example' });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://a.example');
  const bad = handleOptions(req('https://b.example', 'OPTIONS'), { ALLOWED_ORIGIN: 'https://a.example' });
  assert.equal(bad.status, 403);
});
