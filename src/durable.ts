import { applyStateEvent, toPublicActivity } from './store.ts';
import type { Env, StoredState, WebhookInput } from './types.ts';

const STATE_KEY = 'activity';

/** Single-writer Durable Object holding the active scrobble state. */
export class ScroxyState {
  private readonly ctx: DurableObjectState;
  private readonly env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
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
