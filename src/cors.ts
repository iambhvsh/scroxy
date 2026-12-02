import type { Env } from './types.ts';

const EXPOSED_HEADERS =
  'X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, X-Cache';

function isAllowedHostPattern(hostname: string, patternHost: string): boolean {
  if (!patternHost.startsWith('*.')) return hostname === patternHost;
  const suffix = patternHost.slice(1); // ".example.com"
  if (!hostname.endsWith(suffix) || hostname.length <= suffix.length) return false;
  const sub = hostname.slice(0, -suffix.length);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(sub);
}

function matchesPattern(originUrl: URL, rawPattern: string): boolean {
  const pattern = rawPattern.trim().toLowerCase();
  if (!pattern) return false;

  const wildcardMatch = pattern.match(/^(https?):\/\/\*\.([a-z0-9.-]+)(?::(\d+))?$/);
  if (wildcardMatch) {
    const [, proto, baseHost, port = ''] = wildcardMatch;
    if (originUrl.protocol !== `${proto}:` || originUrl.port !== port) return false;
    return isAllowedHostPattern(originUrl.hostname.toLowerCase(), `*.${baseHost}`);
  }

  try {
    const parsed = new URL(pattern);
    return (
      originUrl.protocol === parsed.protocol &&
      originUrl.hostname.toLowerCase() === parsed.hostname.toLowerCase() &&
      originUrl.port === parsed.port
    );
  } catch {
    return false;
  }
}

export function resolveCors(
  request: Request,
  env: Env
): { allowed: boolean; headers: Record<string, string> } {
  const setting = env.ALLOWED_ORIGIN?.trim() || '*';
  if (setting === '*') {
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-proxy-secret, x-webhook-secret',
        'Access-Control-Max-Age': '86400',
        'Access-Control-Expose-Headers': EXPOSED_HEADERS,
      },
    };
  }

  const origin = request.headers.get('origin')?.trim();
  if (!origin) {
    return { allowed: true, headers: { Vary: 'Origin' } };
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
    if (parsed.origin !== origin || parsed.username || parsed.password) {
      return { allowed: false, headers: { Vary: 'Origin' } };
    }
  } catch {
    return { allowed: false, headers: { Vary: 'Origin' } };
  }

  const patterns = setting.split(',').filter(Boolean);
  const matched = patterns.some((pattern) => matchesPattern(parsed, pattern));
  if (!matched) {
    return { allowed: false, headers: { Vary: 'Origin' } };
  }

  return {
    allowed: true,
    headers: {
      'Access-Control-Allow-Origin': parsed.origin,
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-proxy-secret, x-webhook-secret',
      'Access-Control-Max-Age': '86400',
      'Access-Control-Expose-Headers': EXPOSED_HEADERS,
      Vary: 'Origin',
    },
  };
}

/** Respond to CORS preflight requests. */
export function handleOptions(request: Request, env: Env): Response {
  const cors = resolveCors(request, env);
  if (!cors.allowed || !request.headers.get('origin')) {
    return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
  }
  return new Response(null, { status: 204, headers: cors.headers });
}
