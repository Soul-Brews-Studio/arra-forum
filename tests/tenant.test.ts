// Which tenant a request is for: the plugin's reading of the headers is compared with core's (src/middleware/tenant.ts)
// over the same header sets, with API keys and tenant tokens configured. A tenant it misreads would show another's threads.
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ARRA_DIR, coreDb, routeCtx, tmpDir } from './helpers.ts';
import { createRouteHandlers } from '../forum-routes.ts';
import { parseTokens, tenantFromArgs, tenantFromHeaders } from '../forum-tenant.ts';

const core = await import(join(ARRA_DIR, 'src/middleware/tenant.ts'));
const coreMcp = await import(join(ARRA_DIR, 'src/mcp/tenant.ts'));
process.env.ORACLE_TENANT_API_KEYS = 'key-tenant=secret-key-1,other=secret-key-2';
process.env.ORACLE_TENANT_TOKENS = 'locked=tok-1,*=tok-any';
afterAll(() => { delete process.env.ORACLE_TENANT_API_KEYS; delete process.env.ORACLE_TENANT_TOKENS; });

const outcome = (fn: () => unknown) => { try { return { tenant: fn() }; } catch (e) { return { error: (e as Error).message }; } };

const HEADER_SETS: Record<string, string>[] = [
  {}, { 'x-oracle-tenant': 'acme' }, { 'x-tenant-id': 'acme' }, { 'x-org-id': 'acme' }, { 'x-oracle-tenant': 'acme', 'x-org-id': 'acme' },
  { 'x-oracle-tenant': 'acme', 'x-org-id': 'beta' }, { 'x-oracle-tenant': '-bad' }, { 'x-oracle-tenant': 'constructor' }, { 'x-oracle-tenant': 'a'.repeat(129) },
  { 'x-api-key': 'secret-key-1' }, { authorization: 'Bearer secret-key-2' }, { 'x-api-key': 'wrong' }, { 'x-api-key': 'secret-key-1', 'x-oracle-tenant': 'key-tenant' },
  { 'x-api-key': 'secret-key-1', 'x-oracle-tenant': 'acme' },
  { 'x-oracle-tenant': 'locked' }, { 'x-oracle-tenant': 'locked', 'x-oracle-tenant-token': 'tok-1' }, { 'x-oracle-tenant': 'locked', 'x-oracle-tenant-token': 'nope' },
  { 'x-oracle-tenant': 'acme', 'x-oracle-tenant-token': 'tok-any' }, { 'x-oracle-tenant': 'acme' },
];

describe('headers', () => {
  test.each(HEADER_SETS.map((h) => [JSON.stringify(h), h]))('%s', (_label, headers) => {
    const request = new Request('http://local/api/threads', { headers: headers as Record<string, string> });
    expect(outcome(() => tenantFromHeaders(request.headers))).toEqual(outcome(() => core.tenantIdFor(new Request('http://local/api/threads', { headers: headers as Record<string, string> }))));
  });

  test('token config: JSON and comma forms read like core, a broken one throws core\'s message', () => {
    for (const raw of ['', '{"a":"1","*":"2"}', 'a=1, b=2', '{"a":1}', '{', 'a', '=x', 'bad id=1']) {
      expect(outcome(() => parseTokens(raw))).toEqual(outcome(() => core.parseTenantTokens(raw)));
    }
  });
});

describe('MCP arguments and environment', () => {
  test('an argument, then ORACLE_TENANT_ID, then ORACLE_TENANT, validated like core', () => {
    const cases: [Record<string, unknown>, Record<string, string>][] = [
      [{}, {}], [{ tenant: 'acme' }, {}], [{ tenantId: ' acme ' }, {}], [{ org_id: 'acme' }, {}], [{ tenant: '' }, {}], [{ tenant: '-bad' }, {}],
      [{}, { ORACLE_TENANT_ID: 'from-env' }], [{}, { ORACLE_TENANT: 'from-env2' }], [{ tenant: 'arg' }, { ORACLE_TENANT_ID: 'from-env' }],
    ];
    for (const [args, env] of cases) {
      const saved = { id: process.env.ORACLE_TENANT_ID, t: process.env.ORACLE_TENANT };
      delete process.env.ORACLE_TENANT_ID; delete process.env.ORACLE_TENANT;
      Object.assign(process.env, env);
      const expected = outcome(() => coreMcp.tenantIdFromMcpArgs(args));
      const got = outcome(() => tenantFromArgs(args));
      delete process.env.ORACLE_TENANT_ID; delete process.env.ORACLE_TENANT;
      if (saved.id) process.env.ORACLE_TENANT_ID = saved.id;
      if (saved.t) process.env.ORACLE_TENANT = saved.t;
      expect([args, env, got]).toEqual([args, env, expected]);
    }
  });
});

describe('isolation through the handlers (ported from tests/http/forum/tenant-isolation.test.ts)', () => {
  const sqlite = coreDb(join(tmpDir('arra-forum-tenant-'), 'oracle.db'));
  const h = createRouteHandlers(() => sqlite);
  const as = (tenant: string) => ({ 'x-oracle-tenant': tenant, 'x-oracle-tenant-token': 'tok-any' }); // the env above wants a token from every tenant
  const post = (tenant: string, body: unknown) => h.threadCreate(routeCtx('POST', '/api/thread', body, as(tenant)));
  const titles = async (tenant: string) => ((await h.threadsList(routeCtx('GET', '/api/threads', undefined, as(tenant))).json()) as any).threads.map((t: any) => t.title);

  test('each tenant lists and reads only its own threads; the other tenant gets 404 on read, append and status', async () => {
    const a = (await (await post('ta', { message: 'A', title: 'tenant A' })).json() as any).thread_id;
    const b = (await (await post('tb', { message: 'B', title: 'tenant B' })).json() as any).thread_id;
    expect(await titles('ta')).toEqual(['tenant A']);
    expect(await titles('tb')).toEqual(['tenant B']);
    expect(h.threadGet(routeCtx('GET', `/api/thread/${a}`, undefined, as('ta'), { id: String(a) })).status).toBe(200);
    expect(h.threadGet(routeCtx('GET', `/api/thread/${b}`, undefined, as('ta'), { id: String(b) })).status).toBe(404);
    expect((await post('ta', { message: 'cross', thread_id: b })).status).toBe(404);
    expect(h.threadStatus(routeCtx('PATCH', `/api/thread/${b}/status`, { status: 'closed' }, as('ta'), { id: String(b) })).status).toBe(404);
    expect(sqlite.prepare('SELECT count(*) AS n FROM forum_messages WHERE thread_id = ?').get(b)).toEqual({ n: 1 });
  });

  test('a bad tenant header is a 400 with the middleware\'s message, and nothing is written', async () => {
    const res = await post('-bad', { message: 'x' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid tenant id' });
    expect(sqlite.prepare('SELECT count(*) AS n FROM forum_threads').get()).toEqual({ n: 2 });
  });
});
