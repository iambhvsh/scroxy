import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildLastFmNowPlayingResponse,
  buildLastFmScrobbleResponse,
  parseLastFmNowPlaying,
  parseLastFmParams,
  parseLastFmScrobbles,
  readLastFmMethod,
} from '../../src/lastfm.ts';

const NOW = '2026-12-31T00:00:00.000Z';

test('parseLastFmParams merges query string and body with body winning', () => {
  const params = parseLastFmParams(
    new URL('https://scroxy.test/2.0/?method=track.scrobble&artist=Old'),
    'artist=New&track=Song'
  );
  assert.equal(params.get('method'), 'track.scrobble');
  assert.equal(params.get('artist'), 'New');
  assert.equal(params.get('track'), 'Song');
});

test('readLastFmMethod handles supported methods case-insensitively', () => {
  assert.equal(
    readLastFmMethod(new URLSearchParams({ method: 'track.updateNowPlaying' })),
    'track.updatenowplaying'
  );
  assert.equal(readLastFmMethod(new URLSearchParams({ method: 'track.scrobble' })), 'track.scrobble');
  assert.equal(readLastFmMethod(new URLSearchParams({ method: 'track.love' })), 'track.love');
  assert.equal(readLastFmMethod(new URLSearchParams({ method: 'track.unlove' })), 'track.unlove');
  assert.equal(
    readLastFmMethod(new URLSearchParams({ method: 'auth.getMobileSession' })),
    'auth.getmobilesession'
  );
  assert.equal(readLastFmMethod(new URLSearchParams({ method: 'auth.getSession' })), 'auth.getsession');
  assert.equal(readLastFmMethod(new URLSearchParams({ method: 'user.getInfo' })), 'user.getinfo');
  assert.equal(readLastFmMethod(new URLSearchParams({ method: 'chart.getTopTracks' })), null);
});

test('parseLastFmNowPlaying parses track, artist, album, and duration', () => {
  const event = parseLastFmNowPlaying(
    new URLSearchParams({
      track: 'Daydreaming',
      artist: 'Radiohead',
      album: 'A Moon Shaped Pool',
      duration: '384',
    })
  );
  assert.deepEqual(event, {
    event: 'playing',
    durationSec: 384,
    track: {
      name: 'Daydreaming',
      artist: 'Radiohead',
      album: 'A Moon Shaped Pool',
      date: '',
      url: '',
      artworkUrl: '',
      isLive: true,
    },
  });
  assert.equal(parseLastFmNowPlaying(new URLSearchParams({ track: 'Only Track' })), null);
});

test('parseLastFmScrobbles supports single and sorted indexed batches', () => {
  const single = parseLastFmScrobbles(
    new URLSearchParams({ track: 'One', artist: 'Artist', timestamp: '1700000000', duration: '200' }),
    NOW
  );
  assert.equal(single.length, 1);
  const first = single[0];
  assert.ok(first);
  assert.equal(first.durationSec, 200);
  const singleRes = buildLastFmScrobbleResponse(single);
  assert.equal(singleRes.scrobbles['@attr'].accepted, 1);
  assert.ok(!Array.isArray(singleRes.scrobbles.scrobble));
  assert.equal(singleRes.scrobbles.scrobble.track['#text'], 'One');

  const batch = parseLastFmScrobbles(
    new URLSearchParams({
      'track[0]': 'Later',
      'artist[0]': 'Artist B',
      'timestamp[0]': '1700000200',
      'track[1]': 'Earlier',
      'artist[1]': 'Artist A',
      'timestamp[1]': '1700000100',
      'track[2]': 'Missing Artist',
    }),
    NOW
  );
  assert.equal(batch.length, 2);
  assert.equal(batch[0]?.track.name, 'Earlier');
  assert.equal(batch[1]?.track.name, 'Later');

  const batchRes = buildLastFmScrobbleResponse(batch);
  assert.equal(batchRes.scrobbles['@attr'].accepted, 2);
  assert.ok(Array.isArray(batchRes.scrobbles.scrobble));

  const npRes = buildLastFmNowPlayingResponse(first);
  assert.equal(npRes.nowplaying.track['#text'], 'One');
});
