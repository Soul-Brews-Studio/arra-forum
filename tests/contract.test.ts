// The loader contract: this plugin goes through arra's REAL loader (src/plugins/unified-loader.ts, with the db option the
// server passes, so the migrations run) and the catalog reader. Then the routes and tools answer through it.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { arra, coreDb, fromArra, manifest, stage, tmpDir } from './helpers.ts';

async function boot() {
  const { loadUnifiedPlugins } = await arra('plugins/unified-loader.ts');
  const warnings: string[] = [];
  const data = tmpDir('arra-forum-contract-');
  const sqlite = coreDb(join(data, 'oracle.db'));
  process.env.ORACLE_DB_PATH = join(data, 'oracle.db');
  const { base } = stage();
  const runtime = await loadUnifiedPlugins({ dirs: [base], warn: (m: string) => warnings.push(m), timeoutMs: 2000, db: { sqlite, migrate: true } });
  await runtime.init();
  const { Elysia } = fromArra('elysia');
  const app = runtime.routes.reduce((a: any, r: any) => a.use(r), new Elysia());
  const call = (method: string, path: string, body?: unknown) => app.handle(new Request(`http://local${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { runtime, warnings, sqlite, call };
}

describe('the loader accepts the plugin', () => {
  test('one plugin, no warnings, status ok, every route and tool of plugin.json registered', async () => {
    const { runtime, warnings } = await boot();
    expect(warnings).toEqual([]);
    expect(runtime.pluginCount).toBe(1);
    expect(runtime.pluginStatuses()).toEqual([{ name: 'forum', status: 'ok' }]);
    expect(runtime.mcpTools.map((t: any) => t.name)).toEqual(manifest.mcpTools.map((t: any) => t.name));
    expect(runtime.routes.length).toBe(4);
  });

  test('the catalog reader (what installPlugin runs) reads it and derives what it provides', async () => {
    const { readInstalled } = await arra('catalog/installed.ts');
    const found = readInstalled(stage().dir);
    expect(found).not.toBeNull();
    expect(found.def.name).toBe('forum');
    expect([...found.def.provides].sort()).toEqual(['api', 'mcp']);
  });
});

describe('the routes answer through the loader', () => {
  test('create, read, status, list: the old URLs, the old bodies', async () => {
    const { call } = await boot();
    const created = await call('POST', '/api/thread', { message: 'via the loader', title: 'T' });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ thread_id: 1, message_id: 1, status: 'pending' });
    const read = await (await call('GET', '/api/thread/1')).json() as any;
    expect(read.thread).toMatchObject({ id: 1, title: 'T', status: 'pending' });
    expect(read.messages.map((m: any) => m.content)).toEqual(['via the loader']);
    expect(await (await call('PATCH', '/api/thread/1/status', { status: 'closed' })).json()).toEqual({ success: true, thread_id: 1, status: 'closed' });
    expect(await (await call('GET', '/api/threads?status=closed')).json()).toMatchObject({ total: 1, threads: [{ id: 1, message_count: 1 }] });
  });

  test('the status codes core has: 400 bad id, 404 unknown thread, 409 closed without reopen, 422 bad body', async () => {
    const { call } = await boot();
    await call('POST', '/api/thread', { message: 'x' });
    await call('PATCH', '/api/thread/1/status', { status: 'closed' });
    expect((await call('GET', '/api/thread/abc')).status).toBe(400);
    expect((await call('GET', '/api/thread/99')).status).toBe(404);
    expect((await call('POST', '/api/thread', { message: 'again', thread_id: 1 })).status).toBe(409);
    expect((await call('POST', '/api/thread', { message: 'again', thread_id: 1, reopen: true })).status).toBe(200);
    expect((await call('POST', '/api/thread', {})).status).toBe(422);
  });
});

describe('the tools answer through the loader', () => {
  test('a tool result is a ToolResponse arra passes through unchanged, and a refusal keeps isError', async () => {
    const { runtime } = await boot();
    const sent = await runtime.callMcpTool('oracle_thread', { message: 'from a tool', model: 'sonnet' }) as any;
    expect(JSON.parse(sent.content[0].text)).toMatchObject({ thread_id: 1, status: 'pending' });
    const read = await runtime.callMcpTool('oracle_thread_read', { threadId: 1 }) as any;
    expect(JSON.parse(read.content[0].text).messages[0]).toMatchObject({ role: 'claude', content: 'from a tool' });
    const refused = await runtime.callMcpTool('oracle_thread_update', { threadId: 1, status: 'nope' }) as any;
    expect(refused.isError).toBe(true);
  });
});

describe('what the loader refuses (so a break would show here)', () => {
  test('a handler name that index.ts does not export is { ok:false, handler not found }, not a silent default', async () => {
    const { loadUnifiedPlugins } = await arra('plugins/unified-loader.ts');
    const { base } = stage((dir) => {
      const file = join(dir, 'plugin.json');
      const m = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
      m.mcpTools[0].handler = 'mcpThreadTypo';
      require('node:fs').writeFileSync(file, JSON.stringify(m));
    });
    const runtime = await loadUnifiedPlugins({ dirs: [base], timeoutMs: 2000 });
    expect(await runtime.callMcpTool('oracle_thread', { message: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('handler not found') });
  });
});
