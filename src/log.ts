import type { Env } from './types.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** Resolve a LOG_LEVEL setting, defaulting to `info` for unknown values. */
export function resolveLogLevel(raw: string | undefined): LogLevel {
  const value = raw?.trim().toLowerCase();
  return value && value in ORDER ? (value as LogLevel) : 'info';
}

/** Reduce an unknown thrown value to loggable fields. Never includes request data. */
export function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) return { name: err.name, message: err.message, stack: err.stack };
  return { message: String(err) };
}

/** Structured JSON logger. One line per event, so Workers Logs can index every field. */
export function createLogger(env: Env, base: Record<string, unknown> = {}): Logger {
  const threshold = ORDER[resolveLogLevel(env.LOG_LEVEL)];
  const environment = env.ENVIRONMENT?.trim();
  const emit = (level: Exclude<LogLevel, 'silent'>, msg: string, fields?: Record<string, unknown>): void => {
    if (ORDER[level] < threshold) return;
    const line = JSON.stringify({
      level,
      time: new Date().toISOString(),
      msg,
      ...(environment ? { environment } : {}),
      ...base,
      ...fields,
    });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  };

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
  };
}
