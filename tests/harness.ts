// A real arra app around the forum, for the golden record and its replay: createApp (the whole middleware chain), the
// fetch wrappers the server puts around it (api/v1 rewrite, tenant), and the MCP server's tool call. `plugin: false` is
// core with its own forum (what scripts/record-golden.ts records, from a core that still has it); `plugin: true` is core
// with the forum switched off and this folder loaded through the real loader, the way a server with the plugin installed runs.
import { join } from 'node:path';
import { arra, fakeClock, stage, tmpDir } from './helpers.ts';
import type { RouteStep, ToolStep } from './scenario.ts';

export type Seen = { status: number; headers: Record<string, string>; body: string };
const KEPT_HEADERS = ['location', 'content-type', 'x-oracle-tenant', 'cache-control', 'x-content-type-options', 'x-frame-options', 'referrer-policy'];
const ALL_ON = { search: true, knowledge: true, session: true, forum: true, oracle: true, trace: true, standalone: true };

export async function boot({ plugin }: { plugin: boolean }) {
  const data = tmpDir('arra-forum-golden-');
  Object.assign(process.env, { ORACLE_DATA_DIR: data, ORACLE_DB_PATH: join(data, 'oracle.db'), ORACLE_EMBEDDER: 'none', ORACLE_HTTP_URL: 'http://127.0.0.1:1' });
  for (const name of ['ARRA_API_TOKEN', 'ARRA_API_KEY', 'ORACLE_TENANT_ID', 'ORACLE_TENANT', 'ORACLE_TENANT_TOKENS', 'ORACLE_TENANT_API_KEYS']) delete process.env[name];
  if (plugin) process.env.ORACLE_DISABLE_EXTENSION = 'forum'; else delete process.env.ORACLE_DISABLE_EXTENSION;
  process.chdir(data); // not under a ghq path: no "@repo" suffix on authors, on either side
  const dbModule = await arra('db/index.ts');
  dbModule.resetDefaultDatabaseForTests(process.env.ORACLE_DB_PATH);
  const { createApp } = await arra('server.ts');
  const { createUnifiedRuntimeRef } = await arra('plugins/runtime-routes.ts');
  const { wrapFetchChain } = await arra('middleware/chain.ts');
  const { loadUnifiedPlugins } = await arra('plugins/unified-loader.ts');
  const { OracleMCPServer } = await arra('mcp/server.ts');
  const { runWithTenant } = await arra('middleware/tenant.ts');
  const { headerTenant, stripMcpTenantArgs, tenantIdFromMcpArgs } = await arra('mcp/tenant.ts');
  const warnings: string[] = [];
  const runtime = await loadUnifiedPlugins({ dirs: plugin ? [stage().base] : [], warn: (m: string) => warnings.push(m), db: { sqlite: dbModule.sqlite, migrate: true } });
  await runtime.init();
  const app = createApp({ unifiedPlugins: runtime, runtimeRef: createUnifiedRuntimeRef(runtime), dataDir: data, vectorUrl: '' });
  const serve = wrapFetchChain((request: Request) => app.fetch(request));
  const clock = fakeClock();
  let server: any;

  async function route(step: RouteStep): Promise<Seen> {
    clock.tick();
    const raw = step.raw ?? (step.body === undefined ? undefined : JSON.stringify(step.body));
    const res = await serve(new Request(`http://local${step.path}`, { method: step.method, headers: { 'content-type': 'application/json', ...(step.headers ?? {}) }, body: raw }));
    const headers: Record<string, string> = {};
    for (const name of KEPT_HEADERS) { const value = res.headers.get(name); if (value !== null) headers[name] = value; }
    return { status: res.status, headers, body: await res.text() };
  }

  /** The tool call as src/mcp/server.ts makes it: core's own tool is called the way that server calls it, the plugin's through the server. */
  async function tool(step: ToolStep): Promise<unknown> {
    clock.tick();
    if (plugin) {
      server ??= new OracleMCPServer({ toolGroups: ALL_ON, unifiedRuntime: runtime, installSignalHandlers: false });
      const call = server.server._requestHandlers.get('tools/call');
      // the MCP wire only carries an object as `arguments`: a null or a string reaches the tool as {} (core's recording did the same)
      const args = step.args && typeof step.args === 'object' ? step.args : undefined;
      return call({ method: 'tools/call', params: { name: step.tool, arguments: args } }, { requestInfo: { headers: step.headers ?? {} } });
    }
    const given = step.args && typeof step.args === 'object' ? step.args as Record<string, unknown> : {};
    const { mcpTools } = await arra('tools/mcp-manifest.ts');
    const handler = mcpTools.find((t: any) => t.name === step.tool).handler;
    try {
      const tenantId = tenantIdFromMcpArgs(given, headerTenant(step.headers));
      return await runWithTenant(tenantId, () => handler(stripMcpTenantArgs(given), {}));
    } catch (error) {
      return { content: [{ type: 'text', text: `Error: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
    }
  }

  return { route, tool, serve, runtime, warnings, sqlite: dbModule.sqlite, stop: async () => { clock.restore(); await server?.cleanup?.(); await runtime.stop(); dbModule.closeDb(); } };
}

export async function run<T, S>(steps: S[], each: (step: S) => Promise<T>): Promise<{ step: S; seen: T }[]> {
  const done: { step: S; seen: T }[] = [];
  for (const step of steps) done.push({ step, seen: await each(step) });
  return done;
}
