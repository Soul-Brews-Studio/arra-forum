// Parsing for the four routes. Copied from arra-oracle-v3 src/routes/forum/model.ts. The Elysia schemas
// (threadCreateBody, threadStatusBody) cannot come along, so `checkBody` answers what they answered: a 422 that names
// the property. The detail arrays of Elysia's own report are not reproduced (README, Notes).
import type { MessageRole, ThreadStatus } from './forum-types.ts';

export const threadStatuses = ['active', 'answered', 'pending', 'closed'] as const;
export const messageRoles = ['human', 'oracle', 'claude'] as const;

export function trimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseThreadId(value: unknown): number | null {
  const normalized = typeof value === 'number' ? String(value) : trimmedString(value);
  if (!normalized || !/^[1-9]\d*$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function optionalThreadId(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return parseThreadId(value);
}

export function parseThreadStatus(value: unknown): ThreadStatus | null | undefined {
  const normalized = trimmedString(value);
  if (!normalized) return undefined;
  return (threadStatuses as readonly string[]).includes(normalized) ? normalized as ThreadStatus : null;
}

export function parseMessageRole(value: unknown): MessageRole | null | undefined {
  const normalized = trimmedString(value);
  if (!normalized) return undefined;
  return (messageRoles as readonly string[]).includes(normalized) ? normalized as MessageRole : null;
}

export function parsePagination(query: { limit?: string; offset?: string }) {
  const limit = parseBoundedInt(query.limit, 20, 1, 100, 'limit');
  if (typeof limit === 'string') return { error: limit };
  const offset = parseBoundedInt(query.offset, 0, 0, 10_000, 'offset');
  if (typeof offset === 'string') return { error: offset };
  return { limit, offset };
}

function parseBoundedInt(value: string | undefined, fallback: number, min: number, max: number, label: string): number | string {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value)) return `${label} must be an integer between ${min} and ${max}`;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min) return `${label} must be an integer between ${min} and ${max}`;
  return Math.min(parsed, max);
}

type Field = { name: string; kind: 'string' | 'boolean' | 'string|number'; required?: boolean; minLength?: number };

/** POST /api/thread body, in the order of arra's threadCreateBody. */
export const CREATE_FIELDS: Field[] = [
  { name: 'message', kind: 'string', required: true, minLength: 1 }, { name: 'thread_id', kind: 'string|number' },
  { name: 'title', kind: 'string' }, { name: 'role', kind: 'string' }, { name: 'reopen', kind: 'boolean' },
];
/** PATCH /api/thread/:id/status body (arra's threadStatusBody). */
export const STATUS_FIELDS: Field[] = [{ name: 'status', kind: 'string', required: true, minLength: 1 }];

const found = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

/** null when the body fits, else the 422 body Elysia would have answered (type, on, property, message, summary). */
export function checkBody(body: unknown, fields: Field[]): Record<string, unknown> | null {
  const issue = (property: string, message: string, summary: string) => ({ type: 'validation', on: 'body', property, message, summary });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return issue('', 'Expected object', 'Expected object');
  const record = body as Record<string, unknown>;
  for (const f of fields) {
    const value = record[f.name];
    if (value === undefined) {
      if (f.required) return issue(`/${f.name}`, 'Expected string', `Expected property '${f.name}' to be string but found: undefined`);
      continue;
    }
    if (f.kind === 'string|number') {
      if (typeof value !== 'string' && typeof value !== 'number') return issue(`/${f.name}`, 'Expected union value', `Property '${f.name}' should be one of: 'number', 'string'`);
    } else if (typeof value !== f.kind) {
      const message = `Expected ${f.kind}`;
      // TypeBox words a mistyped string as "Expected property ..." and a mistyped boolean as just "Expected boolean"
      return issue(`/${f.name}`, message, f.kind === 'string' ? `Expected property '${f.name}' to be string but found: ${found(value)}` : message);
    } else if (f.minLength && (value as string).length < f.minLength) {
      const text = `Expected string length greater or equal to ${f.minLength}`;
      return issue(`/${f.name}`, text, text);
    }
  }
  return null;
}
