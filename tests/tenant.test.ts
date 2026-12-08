// Which tenant a call is for: ctx.host.tenant, the same async context core's own tenant filter reads. Over MCP arra's server
// reads the `tenant` argument (or the /mcp header, or ORACLE_TENANT_ID), strips it and runs the tool inside that tenant, so a
// plugin that read its arguments would have seen every tenant's threads (PHASE-B.md, blocker 1). These tests would go red
// if the forum ever stopped narrowing by host.tenant.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { arra, hostTenant } from './helpers.ts';
import { boot } from './harness.ts';

let app: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => { app = await boot({ plugin: true }); });
afterAll(() => app.stop());

const text = (res: any) => JSON.parse(res.content[0].text);
const send = (message: string, tenant?: string, extra: Record<string, unknown> = {}) => app.tool({ tool: 'oracle_thread', args: { message, title: message, ...(tenant ? { tenant } : {}), ...extra } });
const titles = async (tenant?: string, via: 'argument' | 'header' = 'argument') => text(await app.tool(
  via === 'argument' ? { tool: 'oracle_threads', args: tenant ? { tenant } : {} } : { tool: 'oracle_threads', args: {}, headers: { 'x-oracle-tenant': tenant! } },
)).threads.map((t: any) => t.title);

describe('MCP: a call as tenant a never sees tenant b', () => {
  test('list, read, continue and update, by argument, by alias and by header', async () => {
    const a = text(await send('thread of a', 'tenant-a')).thread_id;
    const b = text(await send('thread of b', 'tenant-b')).thread_id;
    expect(a).not.toBe(b);

    expect(await titles('tenant-a')).toEqual(['thread of a']);
    expect(await titles('tenant-b')).toEqual(['thread of b']);
    expect(await titles('tenant-a', 'header')).toEqual(['thread of a']);
    expect(text(await app.tool({ tool: 'oracle_threads', args: { tenant_id: 'tenant-b' } })).threads.map((t: any) => t.title)).toEqual(['thread of b']);

    const readOther = await app.tool({ tool: 'oracle_thread_read', args: { threadId: b, tenant: 'tenant-a' } }) as any;
    expect(readOther).toMatchObject({ isError: true });
    expect(readOther.content[0].text).toBe(`Error: Thread ${b} not found`);
    expect(text(await app.tool({ tool: 'oracle_thread_read', args: { threadId: b, tenant: 'tenant-b' } })).title).toBe('thread of b');

    const cross = await send('cross-tenant write', 'tenant-a', { threadId: b }) as any;
    expect(cross).toMatchObject({ isError: true });
    await app.tool({ tool: 'oracle_thread_update', args: { threadId: b, status: 'closed', tenant: 'tenant-a' } });
    expect(text(await app.tool({ tool: 'oracle_thread_read', args: { threadId: b, tenant: 'tenant-b' } }))).toMatchObject({ status: 'pending', message_count: 1 });
  });

  test('a new thread is written under the caller\'s tenant, and no tenant writes and reads as core\'s default', async () => {
    const id = text(await send('stamped', 'tenant-stamp')).thread_id;
    const row = app.sqlite.prepare('SELECT tenant_id FROM forum_threads WHERE id = ?').get(id);
    expect(row).toEqual({ tenant_id: 'tenant-stamp' });
    const plain = text(await send('no tenant at all')).thread_id;
    expect(app.sqlite.prepare('SELECT tenant_id FROM forum_threads WHERE id = ?').get(plain)).toEqual({ tenant_id: 'default' });
    expect(await titles()).toContain('stamped'); // like core: without a tenant a read is not narrowed
  });

  test('an id that is not a tenant name is refused the way core refuses it, and writes nothing', async () => {
    const before = app.sqlite.prepare('SELECT count(*) AS n FROM forum_threads').get();
    expect(await send('x', '-bad')).toMatchObject({ isError: true, content: [{ text: 'Error: invalid tenant id' }] });
    expect(app.sqlite.prepare('SELECT count(*) AS n FROM forum_threads').get()).toEqual(before);
  });
});

describe('HTTP: the same, by header', () => {
  const as = (tenant: string) => ({ 'x-oracle-tenant': tenant });
  test('each tenant lists and reads only its own; the other gets 404 on read, append and status', async () => {
    const made = JSON.parse((await app.route({ method: 'POST', path: '/api/v1/thread', body: { message: 'h-a', title: 'h-a' }, headers: as('http-a') })).body).thread_id;
    await app.route({ method: 'POST', path: '/api/v1/thread', body: { message: 'h-b', title: 'h-b' }, headers: as('http-b') });
    const list = async (t: string) => JSON.parse((await app.route({ method: 'GET', path: '/api/v1/threads', headers: as(t) })).body).threads.map((x: any) => x.title);
    expect(await list('http-a')).toEqual(['h-a']);
    expect(await list('http-b')).toEqual(['h-b']);
    expect((await app.route({ method: 'GET', path: `/api/v1/thread/${made}`, headers: as('http-b') })).status).toBe(404);
    expect((await app.route({ method: 'POST', path: '/api/v1/thread', body: { message: 'cross', thread_id: made }, headers: as('http-b') })).status).toBe(404);
    expect((await app.route({ method: 'PATCH', path: `/api/v1/thread/${made}/status`, body: { status: 'closed' }, headers: as('http-b') })).status).toBe(404);
    const mine = await app.route({ method: 'GET', path: `/api/v1/thread/${made}`, headers: as('http-a') });
    expect(mine.status).toBe(200);
    expect(mine.headers['x-oracle-tenant']).toBe('http-a');
    expect(app.sqlite.prepare('SELECT count(*) AS n FROM forum_messages WHERE thread_id = ?').get(made)).toEqual({ n: 1 });
  });
});

describe('the unit-test host is core\'s host.tenant', () => {
  test('hostTenant (tests/helpers.ts) and core\'s createHostTenant give the same id, clause and params, with and without a tenant', async () => {
    const { createHostTenant } = await arra('plugins/sdk/members.ts');
    const { runWithTenant } = await arra('middleware/tenant.ts');
    for (const tenant of [undefined, 'tenant-a', 'x.y_z:1']) {
      const real = runWithTenant(tenant, () => { const h = createHostTenant(); return { id: h.id(), plain: h.where(), aliased: h.where('forum_threads') }; });
      const fake = hostTenant(tenant);
      expect({ id: fake.id(), plain: fake.where(), aliased: fake.where('forum_threads') }).toEqual(real);
    }
  });
});
