import { resolveCors } from './cors.ts';
import { jsonResponse, resolveRequestId, withStandardHeaders } from './http.ts';
import { createLogger, serializeError } from './log.ts';
import { routeRequest } from './router.ts';
import type { Env } from './types.ts';

export { ScroxyState } from './durable.ts';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const startedAt = Date.now();
    const requestId = resolveRequestId(request);
    const log = createLogger(env, { requestId });
    const { pathname } = new URL(request.url);

    let response: Response;
    try {
      response = await routeRequest(request, env, ctx, log);
    } catch (err) {
      log.error('unhandled_error', { method: request.method, path: pathname, error: serializeError(err) });
      const cors = resolveCors(request, env);
      response = jsonResponse({ error: 'Internal server error', requestId }, 500, {
        'Cache-Control': 'no-store',
        ...cors.headers,
      });
    }

    const final = withStandardHeaders(response, requestId);
    log.info('request', {
      method: request.method,
      path: pathname,
      status: final.status,
      durationMs: Date.now() - startedAt,
      cache: final.headers.get('X-Cache') ?? undefined,
    });
    return final;
  },
};
