import { ScroxyState } from '../src/durable.ts';
import worker from '../src/index.ts';
import type { Env } from '../src/types.ts';

export const SECRET = 'test-secret';

interface DurableStorageLike {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

/**
 * In-memory Durable Object namespace backed by the real `ScroxyState` class.
 * Requests are queued one at a time with simulated storage latency, a deliberately conservative
 * stand-in for input gates. True concurrency semantics are proven in tests/e2e against workerd.
 */
export function createDurableNamespace(env: Env, latencyMs = 0): DurableObjectNamespace {
  const data = new Map<string, unknown>();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const storage: DurableStorageLike = {
    async get(key) {
      if (latencyMs) await sleep(latencyMs);
      return data.get(key);
    },
    async put(key, value) {
      if (latencyMs) await sleep(latencyMs);
      data.set(key, value);
    },
  };
  const instance = new ScroxyState({ storage } as unknown as DurableObjectState, env);
  let queue: Promise<unknown> = Promise.resolve();

  return {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const run = queue.then(() => instance.fetch(new Request(input, init)));
        queue = run.catch(() => undefined);
        return run;
      },
    }),
  } as unknown as DurableObjectNamespace;
}

export function createEnv(overrides: Partial<Env> = {}): Env {
  const env: Env = { WEBHOOK_SECRET: SECRET, LOG_LEVEL: 'silent', ...overrides };
  if (!('SCROXY_DO' in overrides)) env.SCROXY_DO = createDurableNamespace(env);
  return env;
}

export const ctx = {
  waitUntil: (_promise: Promise<unknown>) => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

let ipCounter = 0;
/** A unique client IP per call keeps the module-level fallback limiter from coupling tests. */
export function freshIp(): string {
  ipCounter += 1;
  return `198.51.100.${(ipCounter % 250) + 1}-${ipCounter}`;
}

export interface CallOptions {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: string;
  auth?: boolean;
  ip?: string;
}

export function call(env: Env, opts: CallOptions = {}): Promise<Response> {
  const { method = 'GET', path = '/', headers = {}, body, rawBody, auth = false, ip = freshIp() } = opts;
  const finalHeaders: Record<string, string> = { 'cf-connecting-ip': ip, ...headers };
  if (auth) finalHeaders.authorization = `Bearer ${SECRET}`;
  const init: RequestInit = { method, headers: finalHeaders };
  if (rawBody !== undefined) init.body = rawBody;
  else if (body !== undefined) init.body = JSON.stringify(body);
  return Promise.resolve(worker.fetch(new Request(`https://scroxy.test${path}`, init), env, ctx));
}

export const send = (env: Env, body: unknown, path = '/scrobble') =>
  call(env, { method: 'POST', path, body, auth: true });

export const read = async (env: Env) =>
  (await call(env, { path: '/activity' })).json() as Promise<Record<string, unknown>>;
