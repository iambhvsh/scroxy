import type { Env } from './types.ts';

async function sha256(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

/** Compare secrets in constant time via SHA-256 digests. */
export async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= (hashA[i] ?? 0) ^ (hashB[i] ?? 0);
  }
  return diff === 0;
}

export async function isReadAuthorized(request: Request, env: Env): Promise<boolean> {
  const secret = env.PROXY_SECRET?.trim();
  if (!secret) return true;
  const provided = request.headers.get('x-proxy-secret')?.trim();
  if (!provided) return false;
  return timingSafeEqualText(provided, secret);
}

export async function isWebhookAuthorized(request: Request, env: Env): Promise<boolean> {
  const secret = env.WEBHOOK_SECRET?.trim();
  if (!secret) return false;

  const headerSecret = request.headers.get('x-webhook-secret')?.trim();
  if (headerSecret) return timingSafeEqualText(headerSecret, secret);

  const auth = request.headers.get('authorization')?.trim() ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  return timingSafeEqualText(auth.slice(7).trim(), secret);
}
