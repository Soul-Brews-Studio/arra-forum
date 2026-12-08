// The four forum routes as handlers. Copied from arra-oracle-v3 src/routes/forum/{thread-create,thread-get,thread-status,
// threads-list}.ts. Each answers with a Response so the status and the bytes match the core routes (a thrown error would
// become { ok:false, error } 500). `open` is where the database comes from (forum-db.ts today, ctx.host.db later).
import type { Database } from 'bun:sqlite';
import { forumStore } from './forum-store.ts';
import { CREATE_FIELDS, STATUS_FIELDS, checkBody, optionalThreadId, parseMessageRole, parsePagination, parseThreadId, parseThreadStatus, trimmedString } from './forum-model.ts';
import { tenantFromHeaders } from './forum-tenant.ts';

type Ctx = { request?: Request; params?: Record<string, string>; query?: Record<string, string>; body?: unknown };

/** What Elysia sends for an object it serializes: compact JSON, utf-8. */
export function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=utf-8' } });
}
/** A body that breaks the schema: arra's error middleware wraps Elysia's report as { success, error, code, details: { message } }. */
const invalid = (issue: Record<string, unknown>) => reply({ success: false, error: 'Unprocessable Entity', code: 422, details: { message: JSON.stringify(issue, null, 2) } }, 422);
const iso = (ms: number) => new Date(ms).toISOString();

export function createRouteHandlers(open: () => Database) {
  /** The store for this request, or the 400 the tenant middleware answers for a bad tenant header. */
  function storeFor(ctx: Ctx) {
    let tenant: string | undefined;
    try {
      tenant = ctx.request ? tenantFromHeaders(ctx.request.headers) : undefined;
    } catch (error) {
      return { response: reply({ error: error instanceof Error ? error.message : String(error) }, 400) };
    }
    return { store: forumStore(open(), tenant) };
  }

  async function threadCreate(ctx: Ctx): Promise<Response> {
    const bad = checkBody(ctx.body, CREATE_FIELDS);
    if (bad) return invalid(bad);
    const scoped = storeFor(ctx);
    if (!scoped.store) return scoped.response;
    const { store } = scoped;
    try {
      const data = ctx.body as any;
      const message = trimmedString(data.message);
      if (!message) return reply({ error: 'Missing required field: message' }, 400);
      const threadId = optionalThreadId(data.thread_id);
      if (threadId === null) return reply({ error: 'Invalid thread_id' }, 400);
      const role = parseMessageRole(data.role);
      if (role === null) return reply({ error: 'Invalid role (human|oracle|claude)' }, 400);
      const existing = threadId === undefined ? null : store.getThread(threadId);
      if (existing?.status === 'closed' && data.reopen !== true) {
        return reply({ error: `Thread ${threadId} is closed. Pass reopen=true to add a new message.`, status: 'closed' }, 409);
      }
      const result = await store.handleThreadMessage({ message, threadId, title: trimmedString(data.title) ?? undefined, role: role || 'human' });
      return reply({ thread_id: result.threadId, message_id: result.messageId, status: result.status, oracle_response: result.oracleResponse, issue_url: result.issueUrl });
    } catch (error) {
      const status = error instanceof Error && /Thread \d+ not found/.test(error.message) ? 404 : 500;
      return reply({ error: error instanceof Error ? error.message : 'Unknown error' }, status);
    }
  }

  function threadGet(ctx: Ctx): Response {
    const threadId = parseThreadId(ctx.params?.id);
    if (!threadId) return reply({ error: 'Invalid thread ID' }, 400);
    const scoped = storeFor(ctx);
    if (!scoped.store) return scoped.response;
    const data = scoped.store.getFullThread(threadId);
    if (!data) return reply({ error: 'Thread not found' }, 404);
    return reply({
      thread: { id: data.thread.id, title: data.thread.title, status: data.thread.status, created_at: iso(data.thread.createdAt), issue_url: data.thread.issueUrl },
      messages: data.messages.map((m) => ({
        id: m.id, role: m.role, content: m.content, author: m.author, principles_found: m.principlesFound, patterns_found: m.patternsFound, created_at: iso(m.createdAt),
      })),
    });
  }

  function threadStatus(ctx: Ctx): Response {
    const bad = checkBody(ctx.body, STATUS_FIELDS);
    if (bad) return invalid(bad);
    const threadId = parseThreadId(ctx.params?.id);
    if (!threadId) return reply({ error: 'Invalid thread ID' }, 400);
    const scoped = storeFor(ctx);
    if (!scoped.store) return scoped.response;
    try {
      const status = parseThreadStatus((ctx.body as any).status);
      if (status === undefined) return reply({ error: 'Missing required field: status' }, 400);
      if (status === null) return reply({ error: 'Invalid status (active|answered|pending|closed)' }, 400);
      if (!scoped.store.updateThreadStatus(threadId, status)) return reply({ error: 'Thread not found' }, 404);
      return reply({ success: true, thread_id: threadId, status });
    } catch {
      return reply({ error: 'Invalid JSON' }, 400);
    }
  }

  function threadsList(ctx: Ctx): Response {
    const query = ctx.query ?? {};
    const status = parseThreadStatus(query.status);
    if (status === null) return reply({ error: 'Invalid status (active|answered|pending|closed)' }, 400);
    const page = parsePagination(query);
    if ('error' in page) return reply({ error: page.error }, 400);
    const scoped = storeFor(ctx);
    if (!scoped.store) return scoped.response;
    const list = scoped.store.listThreads({ status, limit: page.limit, offset: page.offset });
    return reply({
      threads: list.threads.map((t) => ({
        id: t.id, title: t.title, status: t.status, message_count: scoped.store.getMessages(t.id).length, created_at: iso(t.createdAt), issue_url: t.issueUrl,
      })),
      total: list.total,
    });
  }

  return { threadCreate, threadGet, threadStatus, threadsList };
}
