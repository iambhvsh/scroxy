import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyStateEvent,
  createStore,
  emptyState,
  normalizeState,
  toPublicActivity,
} from '../../src/store.ts';
import type { StoredState, Track, WebhookInput } from '../../src/types.ts';

const track = (name: string, artist = 'X'): Track => ({
  name,
  artist,
  album: '',
  date: '',
  url: '',
  artworkUrl: '',
  isLive: false,
});
const playing = (name: string, durationSec?: number): WebhookInput => ({
  event: 'playing',
  track: track(name),
  durationSec,
});
const NOW = 1_000_000;

test('playing sets nowPlaying with an expiry; scrobble sets lastPlayed and clears the same track', () => {
  let state = applyStateEvent(emptyState(), playing('A', 200), {}, NOW);
  assert.equal(state.nowPlaying?.name, 'A');
  assert.equal(state.nowPlaying?.expiresAt, NOW + 230_000);

  state = applyStateEvent(state, { event: 'scrobble', track: track('a') }, {}, NOW);
  assert.equal(state.nowPlaying, null, 'case-insensitive track match clears nowPlaying');
  assert.equal(state.lastPlayed?.name, 'a');
});

test('scrobble of a different track leaves nowPlaying alone', () => {
  let state = applyStateEvent(emptyState(), playing('B'), {}, NOW);
  state = applyStateEvent(state, { event: 'scrobble', track: track('A') }, {}, NOW);
  assert.equal(state.nowPlaying?.name, 'B');
  assert.equal(state.lastPlayed?.name, 'A');
});

test('expiry is clamped to [60s, 1800s] and defaults to NOW_PLAYING_TTL_SECONDS', () => {
  assert.equal(applyStateEvent(emptyState(), playing('A', 5), {}, NOW).nowPlaying?.expiresAt, NOW + 60_000);
  assert.equal(
    applyStateEvent(emptyState(), playing('A', 99999), {}, NOW).nowPlaying?.expiresAt,
    NOW + 1_800_000
  );
  assert.equal(applyStateEvent(emptyState(), playing('A'), {}, NOW).nowPlaying?.expiresAt, NOW + 300_000);
  const env = { NOW_PLAYING_TTL_SECONDS: '120' };
  assert.equal(applyStateEvent(emptyState(), playing('A'), env, NOW).nowPlaying?.expiresAt, NOW + 120_000);
});

test('paused/stopped without a reference clear; with a reference only clear the matching track', () => {
  const live = applyStateEvent(emptyState(), playing('B'), {}, NOW);
  assert.equal(applyStateEvent(live, { event: 'stopped' }, {}, NOW).nowPlaying, null);
  const stale = applyStateEvent(live, { event: 'stopped', trackRef: { name: 'A', artist: 'X' } }, {}, NOW);
  assert.equal(stale.nowPlaying?.name, 'B', 'late stop for an old track must not clear the new one');
  const match = applyStateEvent(live, { event: 'paused', trackRef: { name: 'b', artist: 'x' } }, {}, NOW);
  assert.equal(match.nowPlaying, null);
});

test('applyStateEvent is pure: it never mutates its input', () => {
  const before = applyStateEvent(emptyState(), playing('A'), {}, NOW);
  const snapshot = JSON.stringify(before);
  applyStateEvent(before, { event: 'scrobble', track: track('A') }, {}, NOW);
  applyStateEvent(before, { event: 'stopped' }, {}, NOW);
  assert.equal(JSON.stringify(before), snapshot);
});

test('events without a track are no-ops', () => {
  const state = applyStateEvent(emptyState(), playing('A'), {}, NOW);
  assert.deepEqual(applyStateEvent(state, { event: 'playing' }, {}, NOW), state);
  assert.deepEqual(applyStateEvent(state, { event: 'scrobble' }, {}, NOW), state);
});

test('toPublicActivity hides expired nowPlaying and strips expiresAt', () => {
  const state = applyStateEvent(emptyState(), playing('A', 100), {}, NOW);
  const fresh = toPublicActivity(state, NOW + 1000);
  assert.equal(fresh.nowPlaying?.name, 'A');
  assert.equal('expiresAt' in (fresh.nowPlaying ?? {}), false);
  assert.equal(toPublicActivity(state, NOW + 130_001).nowPlaying, null);
});

test('normalizeState turns corrupt storage into a safe empty state', () => {
  for (const bad of [
    undefined,
    null,
    'x',
    5,
    [],
    { nowPlaying: 'x', lastPlayed: 7 },
    { nowPlaying: { name: 'a' } },
  ]) {
    assert.deepEqual(normalizeState(bad), emptyState());
  }
  const good: StoredState = {
    nowPlaying: { ...track('A'), isLive: true, expiresAt: 5 },
    lastPlayed: track('B'),
  };
  assert.deepEqual(normalizeState(good), good);
});

test('createStore requires the Durable Object binding', () => {
  assert.throws(() => createStore({}), /SCROXY_DO/);
});
