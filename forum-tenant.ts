// Which tenant a request belongs to, read the way arra's middleware reads it (src/middleware/tenant.ts): the explicit
// headers, an API key from ORACLE_TENANT_API_KEYS, then the token check from ORACLE_TENANT_TOKENS. `undefined` means no
// tenant: reads are not narrowed and writes use 'default'. Phase B replaces this file with ctx.host.tenant (#3133).
import { timingSafeEqual } from 'node:crypto';

const TENANT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const RESERVED = new Set(['constructor', 'prototype']);
const ID_HEADERS = ['X-Oracle-Tenant', 'X-Tenant-ID', 'X-Org-Id'];
const MCP_ARG_KEYS = ['tenantId', 'tenant_id', 'tenant', 'orgId', 'org_id'];
type Env = Record<string, string | undefined>;
type TokenMap = Record<string, string>;

const validId = (id: string) => TENANT_PATTERN.test(id) && !RESERVED.has(id.toLowerCase());
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function parseTokens(raw = ''): TokenMap {
  const value = raw.trim();
  if (!value) return {};
  let entries: [string, unknown][];
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('object expected');
      entries = Object.entries(parsed);
    } catch {
      throw new Error('invalid tenant token config');
    }
  } else {
    entries = value.split(',').map((entry) => { const [tenant, ...rest] = entry.split('='); return [tenant.trim(), rest.join('=').trim()]; });
  }
  const map: TokenMap = {};
  for (const [rawTenant, rawToken] of entries) {
    const tenant = rawTenant.trim();
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!tenant && !token) continue;
    if (!tenant || !token || (tenant !== '*' && !validId(tenant))) throw new Error('invalid tenant token config');
    map[tenant] = token;
  }
  return map;
}

function explicitTenant(headers: Headers): string | undefined {
  let resolved: string | undefined;
  for (const name of ID_HEADERS) {
    const tenant = headers.get(name)?.trim();
    if (!tenant) continue;
    if (!validId(tenant)) throw new Error('invalid tenant id');
    if (resolved && resolved !== tenant) throw new Error('conflicting tenant headers');
    resolved = tenant;
  }
  return resolved;
}

function keyTenant(headers: Headers, keys: TokenMap): string | undefined {
  const bearer = (headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? '';
  const actual = headers.get('X-API-Key')?.trim() || bearer;
  if (!actual) return undefined;
  for (const [tenant, expected] of Object.entries(keys)) {
    if (tenant === '*' || !expected || !same(actual, expected)) continue;
    if (!validId(tenant)) throw new Error('invalid tenant id');
    return tenant;
  }
  return undefined;
}

export function tenantFromHeaders(headers: Headers, env: Env = process.env): string | undefined {
  const explicit = explicitTenant(headers);
  const fromKey = keyTenant(headers, parseTokens(env.ORACLE_TENANT_API_KEYS));
  if (explicit && fromKey && explicit !== fromKey) throw new Error('conflicting tenant credentials');
  const tenant = explicit ?? fromKey;
  if (!tenant) return undefined;
  const expected = parseTokens(env.ORACLE_TENANT_TOKENS);
  const wanted = expected[tenant] ?? expected['*'];
  if (wanted) {
    const given = headers.get('X-Oracle-Tenant-Token')?.trim() ?? '';
    if (!given) throw new Error('tenant token required');
    if (!same(given, wanted)) throw new Error('invalid tenant token');
  }
  return tenant;
}

/** MCP calls: the tenant argument if the caller left one in, else ORACLE_TENANT_ID / ORACLE_TENANT. arra strips the
 *  argument before a plugin sees it, so only the environment reaches here today: a blocker for phase B (PHASE-B.md). */
export function tenantFromArgs(args: Record<string, unknown>, env: Env = process.env): string | undefined {
  const explicit = MCP_ARG_KEYS.map((key) => args[key]).find((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const tenant = explicit?.trim() || env.ORACLE_TENANT_ID?.trim() || env.ORACLE_TENANT?.trim() || undefined;
  return tenant ? tenantFromHeaders(new Headers({ 'X-Oracle-Tenant': tenant }), {}) : undefined;
}
