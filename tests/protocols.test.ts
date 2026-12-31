import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, createEnv, read, SECRET } from './helpers.ts';

test('ListenBrainz validate-token works on /apis/listenbrainz/1/validate-token', async () => {
  const env = createEnv();
  const path = '/apis/listenbrainz/1/validate-token';

  const ok = await call(env, { path, headers: { authorization: `Token ${SECRET}` } });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    code: 200,
    message: 'Token valid.',
    valid: true,
    user_name: 'scroxy',
  });

  const bad = await call(env, { path, headers: { authorization: 'Token wrong' } });
  assert.equal(bad.status, 401);
  assert.deepEqual(await bad.json(), { code: 401, message: 'Token invalid.', valid: false });

  const unconfigured = await call(createEnv({ WEBHOOK_SECRET: undefined }), { path });
  assert.equal(unconfigured.status, 503);
});

test('ListenBrainz submit-listens updates nowPlaying and lastPlayed', async () => {
  const env = createEnv();
  const headers = { authorization: `Token ${SECRET}`, 'content-type': 'application/json' };

  const np = await call(env, {
    method: 'POST',
    path: '/apis/listenbrainz/1/submit-listens',
    headers,
    body: {
      listen_type: 'playing_now',
      payload: [
        {
          track_metadata: {
            artist_name: 'Daft Punk',
            track_name: 'Instant Crush',
            release_name: 'Random Access Memories',
            additional_info: { duration_ms: 337000 },
          },
        },
      ],
    },
  });
  assert.equal(np.status, 200);
  assert.deepEqual(await np.json(), { status: 'ok' });

  let activity = (await read(env)) as {
    nowPlaying: { name: string } | null;
    lastPlayed: { name: string } | null;
  };
  assert.equal(activity.nowPlaying?.name, 'Instant Crush');

  const done = await call(env, {
    method: 'POST',
    path: '/apis/listenbrainz/1/submit-listens',
    headers,
    body: {
      listen_type: 'single',
      payload: [
        {
          listened_at: 1714557600,
          track_metadata: {
            artist_name: 'Daft Punk',
            track_name: 'Instant Crush',
          },
        },
      ],
    },
  });
  assert.equal(done.status, 200);
  activity = (await read(env)) as {
    nowPlaying: { name: string } | null;
    lastPlayed: { name: string } | null;
  };
  assert.equal(activity.nowPlaying, null);
  assert.equal(activity.lastPlayed?.name, 'Instant Crush');

  const invalidJson = await call(env, {
    method: 'POST',
    path: '/apis/listenbrainz/1/submit-listens',
    headers,
    rawBody: '{bad',
  });
  assert.equal(invalidJson.status, 400);

  const invalidPayload = await call(env, {
    method: 'POST',
    path: '/apis/listenbrainz/1/submit-listens',
    headers,
    body: { listen_type: 'nope', payload: [] },
  });
  assert.equal(invalidPayload.status, 400);

  const tooLarge = await call(env, {
    method: 'POST',
    path: '/apis/listenbrainz/1/submit-listens',
    headers,
    rawBody: 'x'.repeat(20_000),
  });
  assert.equal(tooLarge.status, 413);
});

test('Last.fm /2.0 supports now playing, scrobble, batch, love, auth, and user info', async () => {
  const env = createEnv();
  const formHeaders = { 'content-type': 'application/x-www-form-urlencoded' };

  const authRes = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: { ...formHeaders, 'x-webhook-secret': SECRET },
    rawBody: new URLSearchParams({ method: 'auth.getMobileSession' }).toString(),
  });
  assert.equal(authRes.status, 200);
  assert.deepEqual(await authRes.json(), {
    session: { name: 'scroxy', key: SECRET, subscriber: 0 },
  });

  const apiKeyRejected = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'auth.getMobileSession', api_key: SECRET }).toString(),
  });
  assert.equal(apiKeyRejected.status, 401);

  const userRes = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'user.getInfo', sk: SECRET }).toString(),
  });
  assert.equal(userRes.status, 200);
  assert.equal(((await userRes.json()) as { user: { name: string } }).user.name, 'scroxy');

  const loveRes = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'track.love', sk: SECRET, track: 'A', artist: 'B' }).toString(),
  });
  assert.equal(loveRes.status, 200);

  const npRes = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({
      method: 'track.updateNowPlaying',
      sk: SECRET,
      track: 'Let It Happen',
      artist: 'Tame Impala',
      album: 'Currents',
      duration: '466',
    }).toString(),
  });
  assert.equal(npRes.status, 200);
  let activity = (await read(env)) as { nowPlaying: { name: string } | null; lastPlayed: { name: string } };
  assert.equal(activity.nowPlaying?.name, 'Let It Happen');

  const scrobbleRes = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({
      method: 'track.scrobble',
      sk: SECRET,
      'track[0]': 'Let It Happen',
      'artist[0]': 'Tame Impala',
      'timestamp[0]': '1714557600',
    }).toString(),
  });
  assert.equal(scrobbleRes.status, 200);
  activity = (await read(env)) as { nowPlaying: { name: string } | null; lastPlayed: { name: string } };
  assert.equal(activity.nowPlaying, null);
  assert.equal(activity.lastPlayed.name, 'Let It Happen');

  const badAuth = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'track.scrobble', sk: 'wrong' }).toString(),
  });
  assert.equal(badAuth.status, 401);

  const badMethod = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'nope', sk: SECRET }).toString(),
  });
  assert.equal(badMethod.status, 400);

  const missingTrack = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'track.updateNowPlaying', sk: SECRET }).toString(),
  });
  assert.equal(missingTrack.status, 400);

  const missingScrobble = await call(env, {
    method: 'POST',
    path: '/2.0',
    headers: formHeaders,
    rawBody: new URLSearchParams({ method: 'track.scrobble', sk: SECRET }).toString(),
  });
  assert.equal(missingScrobble.status, 400);
});
