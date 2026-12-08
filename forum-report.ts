// The 422 report of a body that breaks the schema. Core's routes had Elysia schemas (arra-oracle-v3 src/routes/forum/model.ts:
// threadCreateBody, threadStatusBody); a plugin route has none, so this file answers the way Elysia's TypeBox validator did,
// byte for byte (tests/golden/routes.json has core's answers): the same report, the same key order, `found` cleaned to the
// schema's properties. It knows the two schemas below and nothing else.

type Kind = 'string' | 'boolean' | 'string|number';
type Field = { name: string; kind: Kind; required?: boolean; minLength?: number };
export type Schema = { fields: Field[]; expected: Record<string, string> };

/** POST /api/thread body, in the order of threadCreateBody. */
export const CREATE_SCHEMA: Schema = {
  fields: [
    { name: 'message', kind: 'string', required: true, minLength: 1 }, { name: 'thread_id', kind: 'string|number' },
    { name: 'title', kind: 'string' }, { name: 'role', kind: 'string' }, { name: 'reopen', kind: 'boolean' },
  ],
  expected: { message: ' ' },
};
/** PATCH /api/thread/:id/status body (threadStatusBody). */
export const STATUS_SCHEMA: Schema = { fields: [{ name: 'status', kind: 'string', required: true, minLength: 1 }], expected: { status: ' ' } };

const fieldSchema = (f: Field): Record<string, unknown> => (f.kind === 'string|number' ? { anyOf: [{ type: 'number' }, { type: 'string' }] } : f.minLength ? { minLength: f.minLength, type: f.kind } : { type: f.kind });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const shown = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

/** One TypeBox value error for a field, or null when the value fits. Key order is TypeBox's, which differs by error type. */
function problem(f: Field, record: Record<string, unknown>): Record<string, unknown> | null {
  const value = record[f.name];
  const path = `/${f.name}`;
  const base = { schema: fieldSchema(f), path, ...(value === undefined ? {} : { value }) };
  if (value === undefined) {
    if (!f.required) return null;
    return { type: 54, ...base, message: 'Expected string', errors: [], summary: `Expected property '${f.name}' to be string but found: undefined` };
  }
  if (f.kind === 'string|number') {
    if (typeof value === 'string' || typeof value === 'number') return null;
    return { type: 62, ...base, message: 'Expected union value', errors: [{ iterator: {} }, { iterator: {} }], summary: "Property 'thread_id' should be one of: 'number', 'string'" };
  }
  if (f.kind === 'boolean') {
    return typeof value === 'boolean' ? null : { summary: 'Expected boolean', type: 14, ...base, message: 'Expected boolean', errors: [] };
  }
  if (typeof value !== 'string') return { type: 54, ...base, message: 'Expected string', errors: [], summary: `Expected property '${f.name}' to be string but found: ${shown(value)}` };
  if (f.minLength && value.length < f.minLength) {
    const text = `Expected string length greater or equal to ${f.minLength}`;
    return { summary: text, type: 52, ...base, message: text, errors: [] };
  }
  return null;
}

/** null when the body fits, else the report Elysia put in the 422 (`details.message`, as an object). */
export function validationReport(body: unknown, schema: Schema): Record<string, unknown> | null {
  const names = schema.fields.map((f) => f.name);
  const props = Object.fromEntries(schema.fields.map((f) => [f.name, fieldSchema(f)]));
  const whole = { type: 'object', required: schema.fields.filter((f) => f.required).map((f) => f.name), properties: props, additionalProperties: false };
  const report = (property: string, errors: Record<string, unknown>[], found: unknown) => ({
    type: 'validation', on: 'body', property, message: errors[0].message, summary: errors[0].summary, expected: schema.expected, found, errors,
  });
  // null (JSON `null`) and undefined (no body at all) are not objects: one root error; `value` and `found` are left out when undefined
  if (body === null || body === undefined) return report('root', [{ summary: 'Expected object', type: 46, schema: whole, path: '', value: body, message: 'Expected object', errors: [] }], body);
  const record = isObject(body) ? body : {}; // a JSON string, number, boolean or array is read as an empty object
  const found = Object.fromEntries(names.filter((n) => record[n] !== undefined).map((n) => [n, record[n]]));
  const errors = schema.fields.map((f) => problem(f, record)).filter((e): e is Record<string, unknown> => e !== null);
  return errors.length ? report(String(errors[0].path), errors, found) : null;
}
