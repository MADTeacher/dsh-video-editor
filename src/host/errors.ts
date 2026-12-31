import type { Envelope, ErrorEnvelope, OkEnvelope } from '../shared/contracts.js';

/** Stable error codes shown to the agent and the UI. */
export const ERROR_CODES = {
  INVALID_ARGUMENT: 'E400',
  FORBIDDEN: 'E403',
  NOT_FOUND: 'E404',
  BUSY: 'E409',
  INTERNAL: 'E500',
} as const;

/** Expected domain error: never carries a stack trace into an envelope. */
export class HostError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'HostError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function ok<T extends Record<string, unknown>>(value: T): OkEnvelope<T> {
  return { ok: true, ...value };
}

export function fail(code: string, message: string, details?: Record<string, unknown>): ErrorEnvelope {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

/** Converts any thrown value into an error envelope; unexpected errors keep only their message. */
export function toEnvelope(error: unknown): ErrorEnvelope {
  if (error instanceof HostError) return fail(error.code, error.message, error.details);
  return fail(ERROR_CODES.INTERNAL, error instanceof Error ? error.message : String(error));
}

export function isEnvelope(value: unknown): value is Envelope {
  return typeof value === 'object' && value !== null && typeof (value as { ok?: unknown }).ok === 'boolean';
}
