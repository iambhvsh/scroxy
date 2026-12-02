import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

// biome-ignore lint/suspicious/noExplicitAny: parsed config documents are untyped JSON
type Json = any;

const root = join(import.meta.dirname, '..');
const text = (path: string) => readFileSync(join(root, path), 'utf8');
const json = (path: string) => JSON.parse(text(path));

const wrangler = json('wrangler.jsonc');
const pkg = json('package.json');
const environments: [string, Json][] = [
  ['production', wrangler],
  ['staging', wrangler.env.staging],
];

test('each environment keeps vars and the rate-limit binding in agreement', () => {
  for (const [name, cfg] of environments) {
    const limiter = cfg.ratelimits.find((r: Json) => r.name === 'RATE_LIMITER');
    assert.ok(limiter, `${name}: RATE_LIMITER binding`);
    assert.equal(
      Number(cfg.vars.RATE_LIMIT_MAX),
      limiter.simple.limit,
      `${name}: RATE_LIMIT_MAX == binding limit`
    );
    assert.equal(
      Number(cfg.vars.RATE_LIMIT_WINDOW_SECONDS),
      limiter.simple.period,
      `${name}: window == period`
    );
  }
});

test('environments do not share rate-limit namespaces or worker names', () => {
  const ids = environments.map(([, c]) => c.ratelimits[0].namespace_id);
  assert.equal(new Set(ids).size, ids.length);
  assert.notEqual(wrangler.name, wrangler.env.staging.name);
});

test('every environment binds the Durable Object class and declares its migration', () => {
  for (const [name, cfg] of environments) {
    const binding = cfg.durable_objects.bindings.find((b: Json) => b.name === 'SCROXY_DO');
    assert.equal(binding?.class_name, 'ScroxyState', name);
    assert.ok(
      cfg.migrations.some((m: Json) => m.new_sqlite_classes?.includes('ScroxyState')),
      name
    );
    const tags = cfg.migrations.map((m: Json) => m.tag);
    assert.equal(new Set(tags).size, tags.length, `${name}: migration tags unique`);
  }
  assert.match(text('src/index.ts'), /export \{ ScroxyState \}/);
});

test('both environments define the same set of vars', () => {
  assert.deepEqual(Object.keys(wrangler.vars).sort(), Object.keys(wrangler.env.staging.vars).sort());
});

test('every configurable setting is documented in the README', () => {
  const readme = text('README.md');
  const secrets = text('.dev.vars.example')
    .split('\n')
    .map((l) => l.split('=')[0]?.trim())
    .filter((k): k is string => typeof k === 'string' && k !== '' && !k.startsWith('#'));
  for (const key of [...Object.keys(wrangler.vars), ...secrets]) {
    assert.ok(readme.includes(`\`${key}\``), `README is missing \`${key}\``);
  }
});

test('the version is identical in package.json, the OpenAPI spec, and the top CHANGELOG entry', () => {
  const spec = parse(text('docs/openapi.yaml'));
  const changelog = text('CHANGELOG.md').match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1];
  assert.equal(spec.info.version, pkg.version);
  assert.equal(changelog, pkg.version);
});

test('required project files exist', () => {
  for (const file of [
    'LICENSE',
    'README.md',
    'SECURITY.md',
    'CONTRIBUTING.md',
    'CODE_OF_CONDUCT.md',
    'CHANGELOG.md',
    'docs/architecture.md',
    'docs/operations.md',
    'docs/threat-model.md',
    '.github/CODEOWNERS',
    '.github/dependabot.yml',
    '.github/pull_request_template.md',
    '.github/workflows/ci.yml',
    '.github/workflows/codeql.yml',
  ]) {
    assert.ok(existsSync(join(root, file)), `${file} is missing`);
  }
});

test('GitHub Actions are pinned to full commit SHAs and CI uses least-privilege permissions', () => {
  for (const file of ['ci', 'codeql', 'dependency-review', 'deploy']) {
    const workflow = text(`.github/workflows/${file}.yml`);
    for (const [, ref] of workflow.matchAll(/^\s*-?\s*uses:\s*[^@\s]+@(\S+)/gm)) {
      assert.match(ref as string, /^[0-9a-f]{40}$/, `${file}.yml has an unpinned action: ${ref}`);
    }
    assert.match(workflow, /^permissions:/m, `${file}.yml must declare top-level permissions`);
  }
});

test('package.json pins the package manager and marks the project private', () => {
  assert.match(pkg.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
  assert.equal(pkg.private, true);
});
