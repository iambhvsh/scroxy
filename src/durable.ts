import { applyStateEvent, toPublicActivity } from './store.ts';
import type { Env, StoredState, WebhookInput } from './types.ts';

const STATE_KEY = 'activity';

interface RateLimitRequest {
  key: string;
  limit: number;
  windowSec: number;
}

/** Single-writer Durable Object holding the active scrobble state and rate-limit counters. */
export class ScroxyState {
  private readonly ctx: DurableObjectState;
  private readonly env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === 'POST' && pathname === '/rate-limit') {
      const { key, limit, windowSec } = (await request.json()) as RateLimitRequest;
      const now = Date.now();
      const bucket = Math.floor(now / (windowSec * 1000));
      const resetAt = (bucket + 1) * windowSec;
      const retryAfter = Math.max(1, resetAt - Math.floor(now / 1000));
      const storageKey = `rl:${key}:${bucket}`;

      const current = (await this.ctx.storage.get<number>(storageKey)) ?? 0;
      const allowed = current < limit;
      const next = allowed ? current + 1 : current;
      if (allowed) {
        await this.ctx.storage.put(storageKey, next);
      }

      return Response.json({
        allowed,
        remaining: Math.max(0, limit - next),
        resetAt,
        retryAfter,
      });
    }

    if (request.method === 'POST') {
      const input = (await request.json()) as WebhookInput;
      const now = Date.now();
      const state = (await this.ctx.storage.get<StoredState>(STATE_KEY)) ?? {
        nowPlaying: null,
        lastPlayed: null,
      };
      const next = applyStateEvent(state, input, this.env, now);
      await this.ctx.storage.put(STATE_KEY, next);
      return Response.json(toPublicActivity(next, now));
    }

    const state = (await this.ctx.storage.get<StoredState>(STATE_KEY)) ?? {
      nowPlaying: null,
      lastPlayed: null,
    };
    return Response.json(toPublicActivity(state, Date.now()));
  }
}
