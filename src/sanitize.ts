const MAX_FIELD_LENGTH = 300;

/** Trim and cap a string field. */
export function readText(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_FIELD_LENGTH) : fallback;
}

/** Parse a positive integer env value. */
export function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

/** Parse a non-negative integer env value (0 is meaningful, e.g. "disable caching"). */
export function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const num = Number(raw);
  return Number.isInteger(num) && num >= 0 ? num : fallback;
}

/** Allow HTTPS URLs without embedded credentials. */
export function sanitizeUrl(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return fallback;
    return parsed.toString();
  } catch {
    return fallback;
  }
}

function epochToIso(epoch: number): string {
  const ms = epoch < 1e12 ? epoch * 1000 : epoch;
  return new Date(ms).toISOString();
}

/** Normalize an ISO date or Unix timestamp to ISO-8601. Out-of-range values fall back safely. */
export function sanitizeDate(raw: unknown, fallbackIso: string): string {
  try {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return epochToIso(raw);
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return fallbackIso;
      if (/^\d{9,13}$/.test(trimmed)) return epochToIso(Number(trimmed));
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    }
  } catch {
    // `toISOString` throws RangeError for dates beyond the representable range.
  }
  return fallbackIso;
}
