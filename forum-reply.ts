// How a forum route answers. Core's routes answered through its middleware chain (src/middleware/response-format.ts,
// error.ts, tenant.ts); a plugin route is answered as it is returned, so the bytes of that chain are made here:
//   2xx plain object   -> { success: true, data: <body>, ...<body> }       (a body with a boolean `success` is left as it is)
//   4xx/5xx or `error` -> { success: false, error, ...<body> }
//   422                -> arra's error envelope around the validation report
// plus the `x-oracle-tenant` header core echoes. Security and cache headers are added by core's route guard (#3152).
import type { PluginHost } from './plugin-sdk.d.ts';

type Body = Record<string, unknown>;

/** The envelope core's response-format middleware put on a JSON object (standardizeJsonResponse). */
export function envelope(body: Body, status: number): Body {
  if (typeof body.success === 'boolean') return body;
  if (status >= 400 || typeof body.error === 'string') return { success: false, error: String(body.error ?? 'Request failed'), ...body };
  return { success: true, data: body, ...body };
}

/** The tenant id of the call when there is one: `where()` names it, `id()` alone cannot tell the default tenant from no tenant. */
const callerTenant = (host: PluginHost): string | undefined => host.tenant?.where().params[0];

function respond(host: PluginHost, body: Body, status: number): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const tenant = callerTenant(host);
  if (tenant) headers['x-oracle-tenant'] = tenant;
  return new Response(JSON.stringify(body), { status, headers });
}

export const reply = (host: PluginHost, body: Body, status = 200): Response => respond(host, envelope(body, status), status);

/** 422 for a body that breaks the schema: core's error middleware wrapped Elysia's report like this (correlationId = the request id). */
export function unprocessable(host: PluginHost, request: Request | undefined, report: Body): Response {
  const id = request?.headers.get('x-request-id') ?? request?.headers.get('x-correlation-id') ?? crypto.randomUUID();
  return respond(host, { success: false, error: 'Unprocessable Entity', code: 422, details: { message: JSON.stringify(report, null, 2), correlationId: id } }, 422);
}
