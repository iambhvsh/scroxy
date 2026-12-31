import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { ROUTE_PATHS } from '../src/router.ts';
import { call, createEnv, SECRET } from './helpers.ts';

// biome-ignore lint/suspicious/noExplicitAny: parsed OpenAPI documents are untyped
type Json = Record<string, any>;
const spec = parse(readFileSync(join(import.meta.dirname, '..', 'docs', 'openapi.yaml'), 'utf8')) as Json;

const ajv = new Ajv2020({ strict: false, allErrors: true });
const validatorFor = (name: string) =>
  ajv.compile({ components: spec.components, $ref: `#/components/schemas/${name}` });
const validators = {
  Activity: validatorFor('Activity'),
  Error: validatorFor('Error'),
  Readiness: validatorFor('Readiness'),
};

function resolve(item: Json): Json {
  const ref = item?.$ref as string | undefined;
  if (!ref) return item;
  return ref
    .replace('#/', '')
    .split('/')
    .reduce((node: Json, key) => node[key], spec);
}

const operations: { path: string; method: string; op: Json }[] = [];
for (const [path, rawItem] of Object.entries<Json>(spec.paths)) {
  const item = resolve(rawItem);
  for (const method of ['get', 'post']) if (item[method]) operations.push({ path, method, op: item[method] });
}

test('the spec documents exactly the routes the worker serves', () => {
  assert.deepEqual([...Object.keys(spec.paths)].sort(), [...ROUTE_PATHS].sort());
});

test('every operation has an id, tag, summary and at least one documented error', () => {
  // Alias paths ($ref to the same path item) intentionally share one operation object.
  const ids = new Map<string, Json>();
  for (const { path, method, op } of operations) {
    assert.ok(op.operationId, `${method} ${path} operationId`);
    assert.ok(
      !ids.has(op.operationId) || ids.get(op.operationId) === op,
      `duplicate operationId ${op.operationId}`
    );
    ids.set(op.operationId, op);
    assert.ok(op.summary && op.tags?.length, `${method} ${path} summary/tags`);
    assert.ok(
      Object.keys(op.responses).some((c) => c.startsWith('4')),
      `${method} ${path} has a 4xx`
    );
  }
});

test('GET operations: live responses match documented status codes and schemas', async () => {
  for (const { path, method, op } of operations.filter((o) => o.method === 'get')) {
    const isListenBrainz = path.endsWith('validate-token');
    const res = await call(createEnv(), {
      path,
      headers: isListenBrainz ? { authorization: `Token ${SECRET}` } : undefined,
    });
    assert.ok(String(res.status) in op.responses, `GET ${path} returned undocumented ${res.status}`);
    const body = await res.json();
    const kind =
      path.endsWith('health') || isListenBrainz ? null : path.endsWith('ready') ? 'Readiness' : 'Activity';
    if (kind) {
      const validate = validators[kind as keyof typeof validators];
      assert.ok(validate(body), `${method} ${path}: ${JSON.stringify(validate.errors)}`);
    }
  }
});

test('POST operations: every spec example is accepted and the response matches its schema', async () => {
  for (const { path, op } of operations.filter((o) => o.method === 'post')) {
    const content = resolve(op.requestBody).content;
    if (path === '/2.0') {
      const res = await call(createEnv(), {
        method: 'POST',
        path,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        rawBody: new URLSearchParams({
          method: 'track.updateNowPlaying',
          sk: SECRET,
          track: 'Song',
          artist: 'Artist',
        }).toString(),
      });
      assert.equal(res.status, 200, `POST ${path}`);
      continue;
    }

    const isListenBrainz = path.endsWith('submit-listens');
    const examples = Object.values<Json>(content['application/json'].examples);
    for (const example of examples) {
      const res = await call(createEnv(), {
        method: 'POST',
        path,
        body: example.value,
        auth: !isListenBrainz,
        headers: isListenBrainz ? { authorization: `Token ${SECRET}` } : undefined,
      });
      assert.equal(res.status, 200, `POST ${path} example ${JSON.stringify(example.value)}`);
      const body = (await res.json()) as Json;
      if (isListenBrainz) {
        assert.equal(body.status, 'ok');
      } else {
        assert.equal(body.ok, true);
        const { ok: _ok, ...activity } = body;
        assert.ok(validators.Activity(activity), JSON.stringify(validators.Activity.errors));
      }
    }
  }
});

test('documented error responses match the Error schema (400, 401, 404-free, 413, 429, 503)', async () => {
  const cases: [string, () => Promise<Response>][] = [
    ['401', () => call(createEnv(), { method: 'POST', path: '/v1/scrobble', body: {} })],
    ['400', () => call(createEnv(), { method: 'POST', path: '/v1/scrobble', rawBody: 'x', auth: true })],
    [
      '413',
      () =>
        call(createEnv(), { method: 'POST', path: '/v1/scrobble', rawBody: 'x'.repeat(20000), auth: true }),
    ],
    [
      '503',
      () =>
        call(createEnv({ WEBHOOK_SECRET: undefined }), {
          method: 'POST',
          path: '/v1/scrobble',
          body: {},
          auth: true,
        }),
    ],
    [
      '429',
      async () => {
        const env = createEnv({ RATE_LIMIT_MAX: '1' });
        await call(env, { path: '/v1/activity', ip: 'contract-rl' });
        return call(env, { path: '/v1/activity', ip: 'contract-rl' });
      },
    ],
  ];
  for (const [code, run] of cases) {
    const res = await run();
    assert.equal(String(res.status), code);
    assert.ok(code in resolve(spec.components.pathItems.Scrobble.post).responses || code === '429');
    const body = await res.json();
    assert.ok(validators.Error(body), `${code}: ${JSON.stringify(validators.Error.errors)}`);
  }
  assert.ok(SECRET);
});

test('spec info matches the product: MIT license and semver version', () => {
  assert.equal(spec.info.license.identifier, 'MIT');
  assert.match(spec.info.version, /^\d+\.\d+\.\d+$/);
});
