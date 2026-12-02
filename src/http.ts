/** Headers applied to every response. The API serves JSON only, so a locked-down CSP is safe. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/** Reuse a well-formed inbound `x-request-id`, otherwise mint one. Malformed IDs are never echoed. */
export function resolveRequestId(request: Request): string {
  const inbound = request.headers.get('x-request-id')?.trim();
  if (inbound && REQUEST_ID_PATTERN.test(inbound)) return inbound;
  return crypto.randomUUID();
}

export function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
  headOnly = false
): Response {
  return new Response(headOnly ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/** Stamp the request ID and security headers onto a response. */
export function withStandardHeaders(response: Response, requestId: string): Response {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) out.headers.set(name, value);
  out.headers.set('X-Request-Id', requestId);
  return out;
}
