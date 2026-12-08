// forum: threads between people and oracles. Four routes under /api/thread(s) and four MCP tools (oracle_thread,
// oracle_threads, oracle_thread_read, oracle_thread_update). Every handler is a named export; there is no default.
// The two tables are core's, adopted through plugin.json "db" (migrations/0000_adopt.sql): the rows stay.
import { openDb } from './forum-db.ts';
import { createRouteHandlers } from './forum-routes.ts';
import { createToolHandlers } from './forum-tools.ts';

const routes = createRouteHandlers(openDb);
const tools = createToolHandlers(openDb);

export const threadCreate = routes.threadCreate;
export const threadGet = routes.threadGet;
export const threadStatus = routes.threadStatus;
export const threadsList = routes.threadsList;
export const mcpThread = tools.mcpThread;
export const mcpThreads = tools.mcpThreads;
export const mcpThreadRead = tools.mcpThreadRead;
export const mcpThreadUpdate = tools.mcpThreadUpdate;
