import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isReadAuthorized, isWebhookAuthorized, timingSafeEqualText } from '../../src/auth.ts';

const r = (headers: Record<string, string>) => new Request('https://x/', { headers });

test('timingSafeEqualText', async () => {
  assert.equal(await timingSafeEqualText('abc', 'abc'), true);
  assert.equal(await timingSafeEqualText('abc', 'abd'), false);
  assert.equal(await timingSafeEqualText('abc', 'abcd'), false);
  assert.equal(await timingSafeEqualText('', ''), true);
});

test('webhook: fails closed when no secret is configured', async () => {
  assert.equal(await isWebhookAuthorized(r({ authorization: 'Bearer anything' }), {}), false);
  assert.equal(await isWebhookAuthorized(r({ authorization: 'Bearer ' }), { WEBHOOK_SECRET: '   ' }), false);
});

test('webhook: Bearer and x-webhook-secret both work; wrong or malformed fail', async () => {
  const env = { WEBHOOK_SECRET: 's3cret' };
  assert.equal(await isWebhookAuthorized(r({ authorization: 'Bearer s3cret' }), env), true);
  assert.equal(await isWebhookAuthorized(r({ 'x-webhook-secret': 's3cret' }), env), true);
  assert.equal(await isWebhookAuthorized(r({ authorization: 'Bearer nope' }), env), false);
  assert.equal(await isWebhookAuthorized(r({ authorization: 's3cret' }), env), false);
  assert.equal(await isWebhookAuthorized(r({ authorization: 'Basic s3cret' }), env), false);
  assert.equal(await isWebhookAuthorized(r({}), env), false);
});

test('webhook: header secret takes precedence over Authorization', async () => {
  const env = { WEBHOOK_SECRET: 's3cret' };
  const mixed = r({ 'x-webhook-secret': 'wrong', authorization: 'Bearer s3cret' });
  assert.equal(await isWebhookAuthorized(mixed, env), false);
});

test('read: open when PROXY_SECRET is unset, otherwise requires the header', async () => {
  assert.equal(await isReadAuthorized(r({}), {}), true);
  assert.equal(await isReadAuthorized(r({}), { PROXY_SECRET: '  ' }), true);
  assert.equal(await isReadAuthorized(r({}), { PROXY_SECRET: 'p' }), false);
  assert.equal(await isReadAuthorized(r({ 'x-proxy-secret': 'bad' }), { PROXY_SECRET: 'p' }), false);
  assert.equal(await isReadAuthorized(r({ 'x-proxy-secret': 'p' }), { PROXY_SECRET: 'p' }), true);
});
