// The Forum page's pure helpers: ported from arra-oracle-v3 frontend/src/pages/forum/forumModel.ts and the thread half of
// frontend/src/api/forum.ts (the envelope helpers of that file stayed in core: `host.fetchJson` unwraps `{ data }` itself).
export const FORUM_THREADS_ENDPOINT = '/api/threads';
export const FORUM_THREAD_STATUSES = ['active', 'answered', 'pending', 'closed'] as const;
export type ForumThreadStatus = typeof FORUM_THREAD_STATUSES[number];
export type ForumStatusFilter = ForumThreadStatus | 'all';
export const FORUM_STATUS_OPTIONS: ForumStatusFilter[] = ['all', ...FORUM_THREAD_STATUSES];

export interface ForumThreadSummary {
  id: number;
  title: string;
  status: ForumThreadStatus | string;
  message_count: number;
  created_at: string;
  issue_url?: string | null;
}
export interface ForumThreadsResponse { threads: ForumThreadSummary[]; total: number }
export type ForumThreadQuery = { status?: ForumThreadStatus; limit?: number; offset?: number };

export function toThread(value: unknown): ForumThreadSummary | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === 'number' ? row.id : Number(row.id);
  if (!Number.isSafeInteger(id)) return null;
  const messageCount = typeof row.message_count === 'number' ? row.message_count : Number(row.message_count ?? 0);
  return {
    id,
    title: typeof row.title === 'string' && row.title.trim() ? row.title : `Thread ${id}`,
    status: typeof row.status === 'string' ? row.status : 'active',
    message_count: Number.isFinite(messageCount) ? messageCount : 0,
    created_at: typeof row.created_at === 'string' ? row.created_at : '',
    issue_url: typeof row.issue_url === 'string' ? row.issue_url : null,
  };
}

export function forumThreadsQuery(query: ForumThreadQuery = {}): string {
  const params = new URLSearchParams();
  params.set('limit', String(query.limit ?? 50));
  if (query.offset) params.set('offset', String(query.offset));
  if (query.status) params.set('status', query.status);
  return params.toString();
}

export function normalizeThreads(payload: Partial<ForumThreadsResponse> | null | undefined): ForumThreadsResponse {
  const threads = Array.isArray(payload?.threads)
    ? payload.threads.map(toThread).filter((item): item is ForumThreadSummary => Boolean(item))
    : [];
  const total = typeof payload?.total === 'number' && Number.isFinite(payload.total) ? payload.total : threads.length;
  return { threads, total };
}

/** The request path for a filter, as shown on the page and as sent. */
export function forumEndpointFor(status: ForumStatusFilter): string {
  return `${FORUM_THREADS_ENDPOINT}?${forumThreadsQuery(status === 'all' ? {} : { status })}`;
}

export function statusTone(status: string): string {
  if (status === 'answered') return 'fm-tone-success';
  if (status === 'pending' || status === 'active') return 'fm-tone-warning';
  if (status === 'closed') return 'fm-tone-muted';
  return 'fm-tone-error';
}

export function formatForumDate(value: string): string {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return 'unknown';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function statusCounts(threads: ForumThreadSummary[]): Record<ForumThreadStatus, number> {
  const counts: Record<ForumThreadStatus, number> = { active: 0, answered: 0, pending: 0, closed: 0 };
  for (const thread of threads) {
    if ((FORUM_THREAD_STATUSES as readonly string[]).includes(thread.status)) counts[thread.status as ForumThreadStatus] += 1;
  }
  return counts;
}
