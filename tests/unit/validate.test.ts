import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseWebhook } from '../../src/validate.ts';

const NOW = '2026-01-01T00:00:00.000Z';

test('rejects non-object bodies and unknown events', () => {
  for (const bad of [null, undefined, 'x', 1, [], true]) assert.equal(parseWebhook(bad, NOW), null);
  assert.equal(parseWebhook({ event: 'explode', name: 'a', artist: 'b' }, NOW), null);
});

test('event defaults to scrobble and aliases are normalized', () => {
  assert.equal(parseWebhook({ name: 'a', artist: 'b' }, NOW)?.event, 'scrobble');
  for (const [alias, event] of [
    ['now_playing', 'playing'],
    ['PLAY', 'playing'],
    ['played', 'scrobble'],
    ['finished', 'scrobble'],
    ['pause', 'paused'],
    ['stop', 'stopped'],
  ] as const) {
    assert.equal(parseWebhook({ event: alias, name: 'a', artist: 'b' }, NOW)?.event, event, alias);
  }
});

test('requires both name and artist for playing/scrobble', () => {
  assert.equal(parseWebhook({ event: 'playing', name: 'a' }, NOW), null);
  assert.equal(parseWebhook({ event: 'scrobble', artist: 'b' }, NOW), null);
});

test('accepts alternate field names and nested track objects', () => {
  const parsed = parseWebhook(
    { event: 'playing', track: { title: 'T', author: 'A', albumName: 'Al', videoId: 'dQw4w9WgXcQ' } },
    NOW
  );
  assert.equal(parsed?.track?.name, 'T');
  assert.equal(parsed?.track?.artist, 'A');
  assert.equal(parsed?.track?.album, 'Al');
  assert.equal(parsed?.track?.url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
});

test('joins an artists array and ignores malformed entries', () => {
  const parsed = parseWebhook({ event: 'playing', name: 'T', artists: ['A', { name: 'B' }, 5, {}] }, NOW);
  assert.equal(parsed?.track?.artist, 'A, B');
});

test('picks the last valid thumbnail as artwork', () => {
  const parsed = parseWebhook(
    {
      event: 'playing',
      name: 'T',
      artist: 'A',
      thumbnails: [{ url: 'https://a/1.jpg' }, 'https://a/2.jpg', { url: 'http://insecure/3.jpg' }],
    },
    NOW
  );
  assert.equal(parsed?.track?.artworkUrl, 'https://a/2.jpg');
});

test('duration: durationMs is milliseconds, durationSec/duration are seconds', () => {
  const base = { event: 'playing', name: 'T', artist: 'A' };
  assert.equal(parseWebhook({ ...base, durationMs: 240000 }, NOW)?.durationSec, 240);
  assert.equal(parseWebhook({ ...base, durationSec: 240 }, NOW)?.durationSec, 240);
  assert.equal(parseWebhook({ ...base, duration: 200 }, NOW)?.durationSec, 200);
  assert.equal(parseWebhook({ ...base, lengthSeconds: 10 }, NOW)?.durationSec, 10);
  assert.equal(parseWebhook({ ...base, durationSec: -4 }, NOW)?.durationSec, undefined);
  assert.equal(parseWebhook({ ...base, durationSec: 'x' }, NOW)?.durationSec, undefined);
});

test('live tracks have no date; scrobbles get a normalized date or the fallback', () => {
  assert.equal(parseWebhook({ event: 'playing', name: 'T', artist: 'A', date: 1 }, NOW)?.track?.date, '');
  assert.equal(parseWebhook({ event: 'scrobble', name: 'T', artist: 'A' }, NOW)?.track?.date, NOW);
  assert.equal(
    parseWebhook({ event: 'scrobble', name: 'T', artist: 'A', timestamp: 1714557600 }, NOW)?.track?.date,
    '2024-05-01T10:00:00.000Z'
  );
});

test('paused/stopped optionally carry a track reference', () => {
  assert.deepEqual(parseWebhook({ event: 'stopped' }, NOW), { event: 'stopped' });
  assert.deepEqual(parseWebhook({ event: 'paused', name: 'T', artist: 'A' }, NOW), {
    event: 'paused',
    trackRef: { name: 'T', artist: 'A' },
  });
});

test('fuzz: arbitrary JSON never throws and only returns well-formed results', () => {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const scalar = () =>
    pick<unknown>([null, true, false, 0, -1, 1e21, 'x', '', ' ', 'https://a/b', 'javascript:1', NaN, [], {}]);
  const value = (depth: number): unknown =>
    depth <= 0 || rand() < 0.4
      ? scalar()
      : rand() < 0.5
        ? Array.from({ length: Math.floor(rand() * 4) }, () => value(depth - 1))
        : Object.fromEntries(
            [
              'event',
              'name',
              'title',
              'artist',
              'artists',
              'track',
              'duration',
              'durationMs',
              'date',
              'url',
            ].map((k) => [k, value(depth - 1)])
          );

  for (let i = 0; i < 3000; i += 1) {
    const result = parseWebhook(value(3), NOW);
    if (result === null) continue;
    assert.ok(['playing', 'scrobble', 'paused', 'stopped'].includes(result.event));
    if (result.event === 'playing' || result.event === 'scrobble') {
      assert.ok(result.track && result.track.name.length > 0 && result.track.artist.length > 0);
      assert.ok(result.track.name.length <= 300);
      assert.ok(result.track.url === '' || result.track.url.startsWith('https://'));
    }
  }
});
