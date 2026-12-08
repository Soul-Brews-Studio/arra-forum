// forum: threads between people and oracles. Four routes under /api/thread(s) and four MCP tools (oracle_thread,
// oracle_threads, oracle_thread_read, oracle_thread_update). Every handler is a named export; there is no default.
// The two tables are core's, adopted through plugin.json "db" (migrations/0000_adopt.sql): the rows stay.
// The database and the tenant come from ctx.host (plugin.json "host"): nothing here opens a file or reads a header for a tenant.
import { createToolHandlers } from './forum-tools.ts';

export { threadCreate, threadGet, threadStatus, threadsList } from './forum-routes.ts';

const tools = createToolHandlers();
export const mcpThread = tools.mcpThread;
export const mcpThreads = tools.mcpThreads;
export const mcpThreadRead = tools.mcpThreadRead;
export const mcpThreadUpdate = tools.mcpThreadUpdate;
