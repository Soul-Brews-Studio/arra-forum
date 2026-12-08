// The four forum routes as handlers. Copied from arra-oracle-v3 src/routes/forum/{thread-create,thread-get,thread-status,
// threads-list}.ts. The database and the tenant are ctx.host.db and ctx.host.tenant (plugin.json `host.needs`); the answers
// are built by forum-reply.ts so the status and the bytes match what core answered through its middleware chain.
import type { PluginHost } from './plugin-sdk.d.ts';
import { forumStore } from './forum-store.ts';
import { optionalThreadId, parseMessageRole, parsePagination, parseThreadId, parseThreadStatus, trimmedString } from './forum-model.ts';
import { CREATE_SCHEMA, STATUS_SCHEMA, validationReport } from './forum-report.ts';
import { reply, unprocessable } from './forum-reply.ts';

type Ctx = { host: PluginHost; request?: Request; params?: Record<string, string>; query?: Record<string, string>; body?: unknown };

const iso = (ms: number) => new Date(ms).toISOString();

function storeFor(ctx: Ctx) {
  const { db, tenant } = ctx.host;
  if (!db || !tenant) throw new Error('forum needs host.db and host.tenant: plugin.json "host": { "needs": ["db", "tenant"], "write": ["db"] }');
  return forumStore(db, tenant);
}

export async function threadCreate(ctx: Ctx): Promise<Response> {
  const bad = validationReport(ctx.body, CREATE_SCHEMA);
  if (bad) return unprocessable(ctx.host, ctx.request, bad);
  const store = storeFor(ctx);
  try {
    const data = ctx.body as any;
    const message = trimmedString(data.message);
    if (!message) return reply(ctx.host, { error: 'Missing required field: message' }, 400);
    const threadId = optionalThreadId(data.thread_id);
    if (threadId === null) return reply(ctx.host, { error: 'Invalid thread_id' }, 400);
    const role = parseMessageRole(data.role);
    if (role === null) return reply(ctx.host, { error: 'Invalid role (human|oracle|claude)' }, 400);
    const existing = threadId === undefined ? null : store.getThread(threadId);
    if (existing?.status === 'closed' && data.reopen !== true) {
      return reply(ctx.host, { error: `Thread ${threadId} is closed. Pass reopen=true to add a new message.`, status: 'closed' }, 409);
    }
    const result = await store.handleThreadMessage({ message, threadId, title: trimmedString(data.title) ?? undefined, role: role || 'human' });
    return reply(ctx.host, { thread_id: result.threadId, message_id: result.messageId, status: result.status, oracle_response: result.oracleResponse, issue_url: result.issueUrl });
  } catch (error) {
    const status = error instanceof Error && /Thread \d+ not found/.test(error.message) ? 404 : 500;
    return reply(ctx.host, { error: error instanceof Error ? error.message : 'Unknown error' }, status);
  }
}

export function threadGet(ctx: Ctx): Response {
  const threadId = parseThreadId(ctx.params?.id);
  if (!threadId) return reply(ctx.host, { error: 'Invalid thread ID' }, 400);
  const data = storeFor(ctx).getFullThread(threadId);
  if (!data) return reply(ctx.host, { error: 'Thread not found' }, 404);
  return reply(ctx.host, {
    thread: { id: data.thread.id, title: data.thread.title, status: data.thread.status, created_at: iso(data.thread.createdAt), issue_url: data.thread.issueUrl },
    messages: data.messages.map((m) => ({
      id: m.id, role: m.role, content: m.content, author: m.author, principles_found: m.principlesFound, patterns_found: m.patternsFound, created_at: iso(m.createdAt),
    })),
  });
}

export function threadStatus(ctx: Ctx): Response {
  const bad = validationReport(ctx.body, STATUS_SCHEMA);
  if (bad) return unprocessable(ctx.host, ctx.request, bad);
  const threadId = parseThreadId(ctx.params?.id);
  if (!threadId) return reply(ctx.host, { error: 'Invalid thread ID' }, 400);
  const store = storeFor(ctx);
  try {
    const status = parseThreadStatus((ctx.body as any).status);
    if (status === undefined) return reply(ctx.host, { error: 'Missing required field: status' }, 400);
    if (status === null) return reply(ctx.host, { error: 'Invalid status (active|answered|pending|closed)' }, 400);
    if (!store.updateThreadStatus(threadId, status)) return reply(ctx.host, { error: 'Thread not found' }, 404);
    return reply(ctx.host, { success: true, thread_id: threadId, status });
  } catch {
    return reply(ctx.host, { error: 'Invalid JSON' }, 400);
  }
}

export function threadsList(ctx: Ctx): Response {
  const query = ctx.query ?? {};
  const status = parseThreadStatus(query.status);
  if (status === null) return reply(ctx.host, { error: 'Invalid status (active|answered|pending|closed)' }, 400);
  const page = parsePagination(query);
  if ('error' in page) return reply(ctx.host, { error: page.error }, 400);
  const store = storeFor(ctx);
  const list = store.listThreads({ status, limit: page.limit, offset: page.offset });
  return reply(ctx.host, {
    threads: list.threads.map((t) => ({
      id: t.id, title: t.title, status: t.status, message_count: store.getMessages(t.id).length, created_at: iso(t.createdAt), issue_url: t.issueUrl,
    })),
    total: list.total,
  });
}
