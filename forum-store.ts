// The forum's data layer over forum_threads and forum_messages. Copied from arra-oracle-v3 src/forum/handler.ts
// (drizzle there, ctx.host.db here: a plugin folder has no node_modules). The tenant is ctx.host.tenant, which reads the
// caller's tenant from the same async context core's own tenant filter reads: no tenant reads every tenant and writes
// 'default', like core without a tenant.
import type { HostDb, HostTenant } from './plugin-sdk.d.ts';
import { boundedInteger, normalizeStoredRole, normalizeStoredStatus, optionalCount, optionalText, requiredText, validThreadId, validateRole, validateStatus } from './forum-validation.ts';
import type { ForumMessage, ForumThread, MessageRole, OracleThreadInput, OracleThreadOutput, ThreadStatus } from './forum-types.ts';

type Row = Record<string, any>;

/** The repo name when the process runs under a ghq path (github.com/<owner>/<repo>), as arra's getProjectContext finds it. */
export function projectFromPath(cwd: string): string | undefined {
  return cwd.match(/github\.com\/([^/]+)\/([^/]+)/)?.[2];
}

function toThread(row: Row): ForumThread {
  return {
    id: row.id, title: row.title, createdBy: row.created_by || 'unknown', status: normalizeStoredStatus(row.status),
    issueUrl: row.issue_url || undefined, issueNumber: row.issue_number ?? undefined, project: row.project || undefined,
    createdAt: row.created_at, updatedAt: row.updated_at, syncedAt: row.synced_at ?? undefined,
  };
}

function toMessage(row: Row): ForumMessage {
  return {
    id: row.id, threadId: row.thread_id, role: normalizeStoredRole(row.role), content: row.content, author: row.author || undefined,
    principlesFound: row.principles_found ?? undefined, patternsFound: row.patterns_found ?? undefined,
    searchQuery: row.search_query || undefined, commentId: row.comment_id ?? undefined, createdAt: row.created_at,
  };
}

export function forumStore(db: HostDb, tenant: HostTenant, project: () => string | undefined = () => projectFromPath(process.cwd())) {
  /** `AND forum_threads.tenant_id = ?` for the caller's tenant, nothing when there is none. */
  const scope = () => tenant.where('forum_threads');

  function getThread(threadId: number): ForumThread | null {
    if (!validThreadId(threadId)) return null;
    const { clause, params } = scope();
    const row = db.get<Row>(`SELECT * FROM forum_threads WHERE id = ? ${clause}`, [threadId, ...params]);
    return row ? toThread(row) : null;
  }

  function createThread(title: string, createdBy = 'user', projectName?: string): ForumThread {
    const now = Date.now();
    const cleanTitle = requiredText(title, 'Thread title');
    const cleanCreator = optionalText(createdBy) ?? 'user';
    const cleanProject = optionalText(projectName);
    // host.db reads run with query_only on, so the new id comes from run(), not from INSERT ... RETURNING
    const id = Number(db.run(
      `INSERT INTO forum_threads (title, tenant_id, created_by, status, project, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?)`,
      [cleanTitle, tenant.id(), cleanCreator, cleanProject || null, now, now],
    ).lastInsertRowid);
    return { id, title: cleanTitle, createdBy: cleanCreator, status: 'active', project: cleanProject, createdAt: now, updatedAt: now };
  }

  function updateThreadStatus(threadId: number, status: ThreadStatus): boolean {
    validateStatus(status);
    if (!getThread(threadId)) return false;
    const { clause, params } = scope();
    db.run(`UPDATE forum_threads SET status = ?, updated_at = ? WHERE id = ? ${clause}`, [status, Date.now(), threadId, ...params]);
    return true;
  }

  function listThreads(options: { status?: ThreadStatus; project?: string; limit?: number; offset?: number } = {}): { threads: ForumThread[]; total: number } {
    const limit = boundedInteger(options.limit, 20, 1, 100, 'limit');
    const offset = boundedInteger(options.offset, 0, 0, 10_000, 'offset');
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (options.status) { where.push('status = ?'); args.push(validateStatus(options.status)); }
    const cleanProject = optionalText(options.project);
    if (cleanProject) { where.push('project = ?'); args.push(cleanProject); }
    const { params } = scope();
    if (params.length) { where.push('tenant_id = ?'); args.push(...params); }
    const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = db.get<{ n: number }>(`SELECT count(*) AS n FROM forum_threads${clause}`, args)!.n;
    const rows = db.all<Row>(`SELECT * FROM forum_threads${clause} ORDER BY updated_at DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
    return { threads: rows.map(toThread), total };
  }

  function addMessage(
    threadId: number, role: MessageRole, content: string,
    options: { author?: string; principlesFound?: number; patternsFound?: number; searchQuery?: string } = {},
  ): ForumMessage {
    if (!getThread(threadId)) throw new Error(`Thread ${threadId} not found`);
    const now = Date.now();
    const cleanRole = validateRole(role);
    const cleanContent = requiredText(content, 'Message content');
    const cleanAuthor = optionalText(options.author);
    const cleanSearch = optionalText(options.searchQuery);
    const cleanPrinciples = optionalCount(options.principlesFound, 'principlesFound');
    const cleanPatterns = optionalCount(options.patternsFound, 'patternsFound');
    const id = Number(db.run(
      `INSERT INTO forum_messages (thread_id, role, content, author, principles_found, patterns_found, search_query, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [threadId, cleanRole, cleanContent, cleanAuthor || null, cleanPrinciples ?? null, cleanPatterns ?? null, cleanSearch || null, now],
    ).lastInsertRowid);
    const { clause, params } = scope();
    db.run(`UPDATE forum_threads SET updated_at = ? WHERE id = ? ${clause}`, [now, threadId, ...params]);
    return { id, threadId, role: cleanRole, content: cleanContent, author: cleanAuthor, principlesFound: cleanPrinciples, patternsFound: cleanPatterns, searchQuery: cleanSearch, createdAt: now };
  }

  function getMessages(threadId: number): ForumMessage[] {
    if (!getThread(threadId)) return [];
    return db.all<Row>('SELECT * FROM forum_messages WHERE thread_id = ? ORDER BY created_at', [threadId]).map(toMessage);
  }

  async function handleThreadMessage(input: OracleThreadInput): Promise<OracleThreadOutput> {
    const { message, threadId, title, role = 'human', model } = input;
    const cleanMessage = requiredText(message, 'Message content');
    const cleanRole = validateRole(role);
    const projectName = project();
    const baseAuthor = cleanRole === 'human' ? 'user' : optionalText(model) || 'claude';
    const author = projectName ? `${baseAuthor}@${projectName}` : baseAuthor;
    let thread: ForumThread;
    if (threadId !== undefined) {
      if (!validThreadId(threadId)) throw new Error('Invalid thread ID');
      const existing = getThread(threadId);
      if (!existing) throw new Error(`Thread ${threadId} not found`);
      thread = existing;
    } else {
      const threadTitle = optionalText(title) ?? cleanMessage.slice(0, 50) + (cleanMessage.length > 50 ? '...' : '');
      thread = createThread(threadTitle, author, projectName);
    }
    const userMessage = addMessage(thread.id, cleanRole, cleanMessage, { author });
    if (cleanRole === 'human' || cleanRole === 'claude') updateThreadStatus(thread.id, 'pending');
    const updated = getThread(thread.id)!;
    return { threadId: thread.id, messageId: userMessage.id, status: updated.status as ThreadStatus, issueUrl: updated.issueUrl };
  }

  function getFullThread(threadId: number): { thread: ForumThread; messages: ForumMessage[] } | null {
    const thread = getThread(threadId);
    return thread ? { thread, messages: getMessages(threadId) } : null;
  }

  return { createThread, getThread, updateThreadStatus, listThreads, addMessage, getMessages, handleThreadMessage, getFullThread };
}

export type ForumStore = ReturnType<typeof forumStore>;
