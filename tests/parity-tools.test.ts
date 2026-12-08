// Parity: core's four MCP tools (src/tools/forum.ts, wrapped the way src/mcp/server.ts wraps a call) and the plugin's
// handlers answer the same ToolResponse, JSON byte for byte. The definitions in plugin.json are core's, compared whole.
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ARRA_DIR, coreDb, fakeClock, manifest, tmpDir } from './helpers.ts';
import { createToolHandlers } from '../forum-tools.ts';

const data = tmpDir('arra-forum-tools-');
process.env.ORACLE_DATA_DIR = data;
process.env.ORACLE_DB_PATH = join(data, 'core.db');
const coreDbModule = await import(join(ARRA_DIR, 'src/db/index.ts'));
const { runWithTenant } = await import(join(ARRA_DIR, 'src/middleware/tenant.ts'));
const forum = await import(join(ARRA_DIR, 'src/tools/forum.ts'));
const { mcpTools } = await import(join(ARRA_DIR, 'src/tools/mcp-manifest.ts'));
const { TOOL_GROUPS } = await import(join(ARRA_DIR, 'src/config/tool-groups-core.ts'));
coreDb(process.env.ORACLE_DB_PATH);
coreDbModule.resetDefaultDatabaseForTests(process.env.ORACLE_DB_PATH);
const pluginSqlite = coreDb(join(data, 'plugin.db'));
const plugin = createToolHandlers(() => pluginSqlite);
const clock = fakeClock();
afterAll(() => { clock.restore(); coreDbModule.closeDb(); delete process.env.ORACLE_TENANT_ID; });

const CORE: Record<string, (input: any) => Promise<any>> = {
  oracle_thread: forum.handleThread, oracle_threads: forum.handleThreads, oracle_thread_read: forum.handleThreadRead, oracle_thread_update: forum.handleThreadUpdate,
};
const PLUGIN: Record<string, (ctx: any) => Promise<any>> = {
  oracle_thread: plugin.mcpThread, oracle_threads: plugin.mcpThreads, oracle_thread_read: plugin.mcpThreadRead, oracle_thread_update: plugin.mcpThreadUpdate,
};

/** src/mcp/server.ts: the handler runs inside the tenant, and a throw becomes `Error: <message>` with isError. */
async function viaCore(tool: string, input: unknown, tenant?: string) {
  try {
    return await runWithTenant(tenant, () => CORE[tool](input));
  } catch (error) {
    return { content: [{ type: 'text', text: `Error: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
  }
}
const viaPlugin = (tool: string, input: unknown) => PLUGIN[tool]({ source: 'mcp', plugin: 'forum', args: [input], body: input });

async function same(calls: [string, unknown][], tenant?: string) {
  for (const [tool, input] of calls) {
    clock.tick();
    const label = `${tool} ${JSON.stringify(input)}`;
    const [a, b] = [await viaCore(tool, input, tenant), await viaPlugin(tool, input)];
    expect([label, JSON.stringify(b)]).toEqual([label, JSON.stringify(a)]);
  }
}

describe('the definitions', () => {
  test('plugin.json carries core\'s name, description and input schema for each tool, whole', () => {
    expect(manifest.mcpTools.map((t: any) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })))
      .toEqual(forum.forumToolDefs.map((d: any) => ({ name: d.name, description: d.description, inputSchema: d.inputSchema })));
  });

  test('group and read-only flag are core\'s (src/tools/mcp-manifest.ts), and the group lists exactly these tools', () => {
    const core = mcpTools.filter((t: any) => t.group === 'forum').map((t: any) => [t.name, t.group, t.readOnly, t.enabledByDefault]);
    expect(manifest.mcpTools.map((t: any) => [t.name, t.group, t.readOnly, t.enabledByDefault])).toEqual(core);
    expect(TOOL_GROUPS.forum).toEqual(manifest.mcpTools.map((t: any) => t.name));
  });
});

describe('the calls', () => {
  test('send: new thread, continue, roles, models, titles, and the closed gate with and without reopen', async () => {
    await same([
      ['oracle_thread', { message: 'first from a tool' }],
      ['oracle_thread', { message: 'second', threadId: 1, role: 'human' }],
      ['oracle_thread', { message: 'third', threadId: 1, model: 'opus' }],
      ['oracle_thread', { message: 'titled', title: 'My title', model: 'sonnet', role: 'claude' }],
      ['oracle_thread_update', { threadId: 1, status: 'closed' }],
      ['oracle_thread', { message: 'into closed', threadId: 1 }],
      ['oracle_thread', { message: 'into closed, reopen', threadId: 1, reopen: true }],
      ['oracle_thread', { message: 'reopen false', threadId: 1, reopen: false }],
    ]);
  });

  test('send refuses: no message, blank message, wrong type, unknown thread, bad ids, bad role', async () => {
    await same([
      ['oracle_thread', {}], ['oracle_thread', { message: '  ' }], ['oracle_thread', { message: 5 }], ['oracle_thread', null], ['oracle_thread', 'text'],
      ['oracle_thread', { message: 'x', threadId: 999 }], ['oracle_thread', { message: 'x', threadId: 0 }], ['oracle_thread', { message: 'x', threadId: -3 }],
      ['oracle_thread', { message: 'x', threadId: '1' }], ['oracle_thread', { message: 'x', role: 'robot' }],
    ]);
  });

  test('list: default, status filter, paging, clamping, and its errors', async () => {
    await same([
      ['oracle_threads', {}], ['oracle_threads', { status: 'closed' }], ['oracle_threads', { status: 'pending' }], ['oracle_threads', { limit: 1 }],
      ['oracle_threads', { limit: 1, offset: 1 }], ['oracle_threads', { limit: 1000 }], ['oracle_threads', { status: 'done' }],
      ['oracle_threads', { limit: -1 }], ['oracle_threads', { offset: 1.5 }], ['oracle_threads', { limit: 0 }],
    ]);
  });

  test('read: whole, limited, unknown, wrong types, missing id', async () => {
    await same([
      ['oracle_thread_read', { threadId: 1 }], ['oracle_thread_read', { threadId: 1, limit: 2 }], ['oracle_thread_read', { threadId: 1, limit: 0 }],
      ['oracle_thread_read', { threadId: 999 }], ['oracle_thread_read', { threadId: '1' }], ['oracle_thread_read', {}], ['oracle_thread_read', null],
    ]);
  });

  test('update: every status, an unknown thread (still success), refusals', async () => {
    await same([
      ...['pending', 'answered', 'active', 'closed'].map((status): [string, unknown] => ['oracle_thread_update', { threadId: 2, status }]),
      ['oracle_thread_update', { threadId: 999, status: 'closed' }], ['oracle_thread_update', { threadId: 2, status: 'done' }],
      ['oracle_thread_update', { threadId: 2 }], ['oracle_thread_update', { threadId: 2, status: 7 }], ['oracle_thread_update', { status: 'closed' }], ['oracle_thread_update', null],
    ]);
  });

  test('a tenant from ORACLE_TENANT_ID: both sides write and list only that tenant\'s threads', async () => {
    process.env.ORACLE_TENANT_ID = 'tenant-env';
    await same([
      ['oracle_thread', { message: 'scoped by env', title: 'E' }], ['oracle_threads', {}], ['oracle_thread_read', { threadId: 1 }], ['oracle_thread_read', { threadId: 5 }],
    ], 'tenant-env');
    delete process.env.ORACLE_TENANT_ID;
    expect(pluginSqlite.prepare(`SELECT tenant_id FROM forum_threads WHERE title = 'E'`).all()).toEqual([{ tenant_id: 'tenant-env' }]);
  });
});
