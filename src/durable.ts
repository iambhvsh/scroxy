import { applyStateEvent, normalizeState, toPublicActivity } from './store.ts';
import type { Env, WebhookInput } from './types.ts';

const STATE_KEY = 'activity';

/**
 * Single-writer Durable Object holding the active scrobble state.
 *
 * Consistency: the request body is fully read BEFORE touching storage, and the read-modify-write
 * below has no `await` between `get` and `put` other than the storage calls themselves. Durable
 * Object input gates therefore serialize concurrent events, so no update can be lost.
 */
export class ScroxyState {
  private readonly ctx: DurableObjectState;
  private readonly env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST') {
      let input: WebhookInput;
      try {
        input = (await request.json()) as WebhookInput;
      } catch {
        return Response.json({ error: 'Invalid event body' }, { status: 400 });
      }

      const now = Date.now();
      const state = normalizeState(await this.ctx.storage.get(STATE_KEY));
      const next = applyStateEvent(state, input, this.env, now);
      await this.ctx.storage.put(STATE_KEY, next);
      return Response.json(toPublicActivity(next, now));
    }

    const state = normalizeState(await this.ctx.storage.get(STATE_KEY));
    return Response.json(toPublicActivity(state, Date.now()));
  }
}
