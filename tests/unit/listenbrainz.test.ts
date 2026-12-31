import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseListenBrainz } from '../../src/listenbrainz.ts';

const NOW = '2026-12-31T00:00:00.000Z';

test('parseListenBrainz: playing_now maps to playing event with metadata', () => {
  const batch = parseListenBrainz(
    {
      listen_type: 'playing_now',
      payload: [
        {
          track_metadata: {
            artist_name: 'Radiohead',
            track_name: 'Nude',
            release_name: 'In Rainbows',
            additional_info: {
              duration_ms: 255000,
              origin_url: 'https://music.youtube.com/watch?v=BbWBRnDK_AE',
              artwork_url: 'https://img.example.com/cover.jpg',
            },
          },
        },
      ],
    },
    NOW
  );
  assert.ok(batch);
  assert.equal(batch.listenType, 'playing_now');
  assert.equal(batch.events.length, 1);
  assert.deepEqual(batch.events[0], {
    event: 'playing',
    durationSec: 255,
    track: {
      name: 'Nude',
      artist: 'Radiohead',
      album: 'In Rainbows',
      date: '',
      url: 'https://music.youtube.com/watch?v=BbWBRnDK_AE',
      artworkUrl: 'https://img.example.com/cover.jpg',
      isLive: true,
    },
  });
});

test('parseListenBrainz: import sorts oldest-first and supports youtube_id + duration sec', () => {
  const batch = parseListenBrainz(
    {
      listen_type: 'import',
      payload: [
        {
          listened_at: 1700000200,
          track_metadata: {
            artist_name: 'Artist B',
            track_name: 'Track B',
            additional_info: { duration: 180, youtube_id: 'dQw4w9WgXcQ' },
          },
        },
        {
          listened_at: 1700000100,
          track_metadata: {
            artist_name: 'Artist A',
            track_name: 'Track A',
          },
        },
      ],
    },
    NOW
  );
  assert.ok(batch);
  assert.equal(batch.events[0]?.track?.name, 'Track A');
  assert.equal(batch.events[1]?.track?.name, 'Track B');
  assert.equal(batch.events[1]?.durationSec, 180);
  assert.equal(batch.events[1]?.track?.url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(batch.events[1]?.track?.isLive, false);
});

test('parseListenBrainz: rejects invalid payloads', () => {
  assert.equal(parseListenBrainz(null, NOW), null);
  assert.equal(parseListenBrainz({ listen_type: 'unknown', payload: [{}] }, NOW), null);
  assert.equal(parseListenBrainz({ listen_type: 'single', payload: [] }, NOW), null);
  assert.equal(
    parseListenBrainz(
      { listen_type: 'single', payload: [{ track_metadata: { artist_name: 'Only Artist' } }] },
      NOW
    ),
    null
  );
});
