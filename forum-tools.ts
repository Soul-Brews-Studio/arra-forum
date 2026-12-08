// The four forum MCP tools as handlers. Copied from arra-oracle-v3 src/tools/forum.ts (the definitions are in
// plugin.json now: same names, descriptions and input schemas). arra's MCP server answers a throw as `Error: <message>`
// with isError; a plugin throw would come back without the prefix, so every handler catches and answers that itself.
import type { PluginHost } from './plugin-sdk.d.ts';
import { forumStore } from './forum-store.ts';

export type ToolResponse = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
type Ctx = { host: PluginHost; body?: unknown; args?: unknown[] };
type Args = Record<string, any>;

const text = (value: unknown): ToolResponse => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const refuse = (value: unknown): ToolResponse => ({ ...text(value), isError: true });
const STATUSES = ['active', 'closed', 'answered', 'pending'] as const;

export function createToolHandlers() {
  const argsOf = (ctx: Ctx): Args => (ctx.body ?? ctx.args?.[0]) as Args;
  /** The caller's tenant is ctx.host.tenant: arra's MCP server strips the `tenant` argument and runs the tool inside that tenant. */
  const storeFor = (ctx: Ctx) => {
    const { db, tenant } = ctx.host;
    if (!db || !tenant) throw new Error('forum needs host.db and host.tenant: plugin.json "host": { "needs": ["db", "tenant"], "write": ["db"] }');
    return forumStore(db, tenant);
  };

  /** Runs a tool and answers a throw the way arra's MCP server does. */
  async function guarded(fn: () => Promise<ToolResponse> | ToolResponse): Promise<ToolResponse> {
    try {
      return await fn();
    } catch (error) {
      return { content: [{ type: 'text', text: `Error: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
    }
  }

  const mcpThread = (ctx: Ctx) => guarded(async () => {
    const input = argsOf(ctx);
    if (input == null || typeof input !== 'object') {
      return refuse({
        success: false,
        error: "arra_thread requires field 'message' (non-empty string).",
        usage: "arra_thread({ message: 'your question or message', threadId?: number, title?: 'optional title' })",
        tip: 'To list threads, use arra_threads(). To read a specific one, use arra_thread_read(threadId).',
      });
    }
    const message = input.message;
    if (typeof message !== 'string' || message.trim().length === 0) {
      return refuse({
        success: false,
        error: "arra_thread requires field 'message' (non-empty string).",
        received: message === undefined ? 'undefined' : typeof message,
        usage: "arra_thread({ message: 'your question...', threadId?: number, title?: 'optional title' })",
      });
    }
    const store = storeFor(ctx);
    // Closed-thread gate: a closed thread is only continued with reopen=true.
    if (typeof input.threadId === 'number') {
      const existing = store.getFullThread(input.threadId);
      if (existing && existing.thread.status === 'closed' && input.reopen !== true) {
        return refuse({
          success: false,
          error: `Thread ${input.threadId} is closed. Pass reopen=true to add a new message and re-open it.`,
          received: { threadId: input.threadId, reopen: input.reopen ?? false, currentStatus: 'closed' },
          tip: "Either pass reopen=true on this call, or arra_thread_update({threadId, status:'active'}) first.",
        });
      }
    }
    const result = await store.handleThreadMessage({
      message: input.message, threadId: input.threadId, title: input.title, role: input.role || 'claude', model: input.model,
    });
    return text({
      thread_id: result.threadId,
      message_id: result.messageId,
      status: result.status,
      oracle_response: result.oracleResponse
        ? { content: result.oracleResponse.content, principles_found: result.oracleResponse.principlesFound, patterns_found: result.oracleResponse.patternsFound }
        : null,
      issue_url: result.issueUrl,
    });
  });

  const mcpThreads = (ctx: Ctx) => guarded(() => {
    const input = argsOf(ctx);
    const store = storeFor(ctx);
    const result = store.listThreads({ status: input.status, limit: input.limit || 20, offset: input.offset || 0 });
    const threads = result.threads.map((thread) => {
      const messages = store.getMessages(thread.id);
      const last = messages[messages.length - 1];
      return {
        id: thread.id, title: thread.title, status: thread.status, message_count: messages.length,
        last_message: last?.content.substring(0, 100) || '', created_at: new Date(thread.createdAt).toISOString(), issue_url: thread.issueUrl,
      };
    });
    return text({ threads, total: result.total });
  });

  const mcpThreadRead = (ctx: Ctx) => guarded(() => {
    const input = argsOf(ctx);
    if (input == null || typeof input !== 'object' || typeof input.threadId !== 'number') {
      return refuse({
        success: false,
        error: "arra_thread_read requires field 'threadId' (number).",
        received: input == null ? 'undefined' : typeof (input as any).threadId,
        usage: 'arra_thread_read({ threadId: 528, limit?: 10 })',
        tip: 'List recent threads with arra_threads().',
      });
    }
    const data = storeFor(ctx).getFullThread(input.threadId);
    if (!data) throw new Error(`Thread ${input.threadId} not found`);
    let messages = data.messages.map((m) => ({ id: m.id, role: m.role, author: m.author, content: m.content, timestamp: new Date(m.createdAt).toISOString() }));
    if (input.limit && input.limit > 0) messages = messages.slice(-input.limit);
    return text({ thread_id: data.thread.id, title: data.thread.title, status: data.thread.status, message_count: data.messages.length, messages });
  });

  const mcpThreadUpdate = (ctx: Ctx) => guarded(() => {
    const input = argsOf(ctx);
    if (input == null || typeof input !== 'object' || typeof input.threadId !== 'number') {
      return refuse({
        success: false,
        error: "arra_thread_update requires field 'threadId' (number).",
        received: input == null ? 'undefined' : typeof (input as any).threadId,
        usage: "arra_thread_update({ threadId: 528, status: 'closed' })",
      });
    }
    if (!input.status || !(STATUSES as readonly string[]).includes(input.status)) {
      return refuse({
        success: false,
        error: "arra_thread_update requires field 'status' to be one of: active, closed, answered, pending.",
        received: input.status === undefined ? 'undefined' : JSON.stringify(input.status),
        allowed: STATUSES,
        usage: "arra_thread_update({ threadId: 528, status: 'closed' })",
      });
    }
    const store = storeFor(ctx);
    store.updateThreadStatus(input.threadId, input.status);
    return text({ success: true, thread_id: input.threadId, status: input.status, title: store.getFullThread(input.threadId)?.thread.title });
  });

  return { mcpThread, mcpThreads, mcpThreadRead, mcpThreadUpdate };
}
