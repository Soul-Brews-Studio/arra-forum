// The requests and tool calls that were recorded from core's forum (tests/golden/*.json) and that the plugin must answer
// the same way. One list, two users: scripts/record-golden.ts runs it against a core that still has the forum, and
// tests/golden.test.ts runs it against the plugin. Order matters: a step may use the ids earlier steps made.

export type RouteStep = { method: string; path: string; body?: unknown; raw?: string; headers?: Record<string, string> };
export type ToolStep = { tool: string; args: unknown; headers?: Record<string, string> };

const a = { 'x-oracle-tenant': 'tenant-a' };
const b = { 'x-oracle-tenant': 'tenant-b' };
const post = (body: unknown, headers?: Record<string, string>): RouteStep => ({ method: 'POST', path: '/api/v1/thread', body, headers });
const get = (path: string, headers?: Record<string, string>): RouteStep => ({ method: 'GET', path, headers });
const patch = (id: string | number, body: unknown, headers?: Record<string, string>): RouteStep => ({ method: 'PATCH', path: `/api/v1/thread/${id}/status`, body, headers });

export const ROUTE_STEPS: RouteStep[] = [
  // create and append: trimmed titles, roles, string ids, the closed-thread gate and reopen
  post({ message: '  first message  ', title: '  Trimmed title  ' }),
  post({ message: 'second', thread_id: 1, role: 'human' }),
  post({ message: 'third', thread_id: '1', role: 'claude' }),
  post({ message: 'oracle says', thread_id: 1, role: 'oracle' }),
  post({ message: 'a title cut from a long message '.repeat(4) }),
  patch(1, { status: 'closed' }),
  post({ message: 'into closed', thread_id: 1 }),
  post({ message: 'into closed, reopen', thread_id: 1, reopen: true }),
  post({ message: 'reopen false', thread_id: 1, reopen: false }),
  // refusals of the create route, by the model and by the schema
  post({ message: '   ' }), post({ message: 'x', role: 'robot' }), post({ message: 'x', thread_id: 'not-a-thread' }),
  post({ message: 'x', thread_id: 0 }), post({ message: 'x', thread_id: 999 }), post({}), post({ message: '' }), post({ message: 5 }),
  post({ message: 'x', thread_id: true }), post({ message: 'x', title: 7 }), post({ message: 'x', reopen: 'yes' }), post({ message: 5, title: 7, reopen: 'yes' }),
  post({ message: 'x', role: 5 }), post({ message: 'extra keys are fine', extra: 1 }), post({ title: 'no message', thread_id: 1 }),
  ...['null', '"text"', '7', 'true'].map((raw): RouteStep => ({ method: 'POST', path: '/api/v1/thread', raw })),
  // read
  ...['1', '2', '999', '1abc', '0', '-1', '1.5'].map((id) => get(`/api/v1/thread/${id}`)),
  // status
  ...['pending', 'answered', 'active', ' closed '].map((status) => patch(2, { status })),
  patch(2, { status: 'done' }), patch(999, { status: 'closed' }), patch('abc', { status: 'closed' }), patch(2, {}), patch(2, { status: 5 }),
  patch(2, { status: '' }), patch(2, { status: '   ' }), patch(2, { status: null }), patch(2, { status: 'closed', extra: 1 }),
  ...['null', '[]', '"closed"'].map((raw): RouteStep => ({ method: 'PATCH', path: '/api/v1/thread/2/status', raw })),
  // list
  ...['', '?status=closed', '?status=pending', '?status=done', '?limit=1', '?limit=1&offset=1', '?limit=1000', '?limit=abc', '?limit=0',
    '?offset=-1', '?offset=10001', '?offset=2', '?limit=', '?status='].map((q) => get(`/api/v1/threads${q}`)),
  // tenants: each creates, lists and reads only its own; the other gets 404 on read, append and status
  post({ message: 'from a', title: 'A' }, a), post({ message: 'from b', title: 'B' }, b),
  get('/api/v1/threads', a), get('/api/v1/threads', b), get('/api/v1/threads'),
  get('/api/v1/thread/3', a), get('/api/v1/thread/3', b),
  post({ message: 'cross', thread_id: 3 }, b), patch(3, { status: 'closed' }, b),
  get('/api/v1/threads', { 'x-oracle-tenant': '-bad' }), post({ message: 'x' }, { 'x-oracle-tenant': '-bad' }),
  get('/api/v1/threads', { 'x-tenant-id': 'tenant-a' }), get('/api/v1/threads', { 'x-org-id': 'tenant-a', 'x-oracle-tenant': 'tenant-b' }),
  // the unversioned URLs (core redirects them to /api/v1/...), other methods, bodies that are not JSON
  get('/api/threads'), get('/api/thread/1'), { method: 'PATCH', path: '/api/thread/1/status', body: { status: 'answered' } }, { method: 'POST', path: '/api/thread', body: { message: 'x' } },
  { method: 'DELETE', path: '/api/v1/thread/1' }, { method: 'PUT', path: '/api/v1/threads' },
  { method: 'POST', path: '/api/v1/thread', raw: 'not json' }, { method: 'POST', path: '/api/v1/thread', raw: '' },
  { method: 'PATCH', path: '/api/v1/thread/1/status', raw: '{"status":' }, { method: 'POST', path: '/api/v1/thread', raw: '[1,2]' },
  // no body at all (a real client that sends none): the validator sees `undefined`, not {}
  { method: 'POST', path: '/api/v1/thread' }, { method: 'PATCH', path: '/api/v1/thread/1/status' },
];

const t = (tool: string, args: unknown, headers?: Record<string, string>): ToolStep => ({ tool, args, headers });

export const TOOL_STEPS: ToolStep[] = [
  t('oracle_thread', { message: 'first from a tool' }), t('oracle_thread', { message: 'second', threadId: 1, role: 'human' }),
  t('oracle_thread', { message: 'third', threadId: 1, model: 'opus' }), t('oracle_thread', { message: 'titled', title: 'My title', model: 'sonnet', role: 'claude' }),
  t('oracle_thread_update', { threadId: 1, status: 'closed' }), t('oracle_thread', { message: 'into closed', threadId: 1 }),
  t('oracle_thread', { message: 'into closed, reopen', threadId: 1, reopen: true }), t('oracle_thread', { message: 'reopen false', threadId: 1, reopen: false }),
  t('oracle_thread', {}), t('oracle_thread', { message: '  ' }), t('oracle_thread', { message: 5 }), t('oracle_thread', null), t('oracle_thread', 'text'),
  t('oracle_thread', { message: 'x', threadId: 999 }), t('oracle_thread', { message: 'x', threadId: 0 }), t('oracle_thread', { message: 'x', threadId: -3 }),
  t('oracle_thread', { message: 'x', threadId: '1' }), t('oracle_thread', { message: 'x', role: 'robot' }),
  t('oracle_threads', {}), t('oracle_threads', { status: 'closed' }), t('oracle_threads', { status: 'pending' }), t('oracle_threads', { limit: 1 }),
  t('oracle_threads', { limit: 1, offset: 1 }), t('oracle_threads', { limit: 1000 }), t('oracle_threads', { status: 'done' }), t('oracle_threads', { limit: -1 }),
  t('oracle_threads', { offset: 1.5 }), t('oracle_threads', { limit: 0 }),
  t('oracle_thread_read', { threadId: 1 }), t('oracle_thread_read', { threadId: 1, limit: 2 }), t('oracle_thread_read', { threadId: 1, limit: 0 }),
  t('oracle_thread_read', { threadId: 999 }), t('oracle_thread_read', { threadId: '1' }), t('oracle_thread_read', {}), t('oracle_thread_read', null),
  ...['pending', 'answered', 'active', 'closed'].map((status) => t('oracle_thread_update', { threadId: 2, status })),
  t('oracle_thread_update', { threadId: 999, status: 'closed' }), t('oracle_thread_update', { threadId: 2, status: 'done' }), t('oracle_thread_update', { threadId: 2 }),
  t('oracle_thread_update', { threadId: 2, status: 7 }), t('oracle_thread_update', { status: 'closed' }), t('oracle_thread_update', null),
  // tenants: the argument (and its aliases), the /mcp header, and a tool that must not see the other tenant's threads
  t('oracle_thread', { message: 'tenant a by argument', title: 'TA', tenant: 'tenant-a' }), t('oracle_thread', { message: 'tenant b by alias', title: 'TB', tenant_id: 'tenant-b' }),
  t('oracle_thread', { message: 'tenant c by header', title: 'TC' }, { 'x-oracle-tenant': 'tenant-c' }),
  t('oracle_threads', { tenant: 'tenant-a' }), t('oracle_threads', { tenantId: 'tenant-b' }), t('oracle_threads', {}, { 'x-oracle-tenant': 'tenant-c' }), t('oracle_threads', {}),
  t('oracle_thread_read', { threadId: 3, tenant: 'tenant-a' }), t('oracle_thread_read', { threadId: 3, tenant: 'tenant-b' }),
  t('oracle_thread', { message: 'cross', threadId: 3, tenant: 'tenant-b' }), t('oracle_thread_update', { threadId: 3, status: 'closed', tenant: 'tenant-b' }),
  t('oracle_threads', { tenant: '-bad' }),
];
