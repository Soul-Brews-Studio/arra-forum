// Parity: the same requests through core's four routes (src/routes/forum/, with its Elysia schemas) and through the
// plugin's handlers answer the same status and the same bytes. Two databases, both built by core's migrations, one clock.
// The one known difference is the 422 report of a body that breaks the schema. Core's route answers Elysia's raw report;
// through the server arra's error middleware wraps it as { success, error, code, details: { message } }, which is what the
// plugin answers. Elysia's detail arrays (expected, found, errors) and the correlationId are not reproduced, so only the
// report's type, on, property, message and summary are compared, the plugin's read out of the envelope.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ARRA_DIR, coreDb, fakeClock, routeCtx, tmpDir } from './helpers.ts';
import { createRouteHandlers } from '../forum-routes.ts';

const data = tmpDir('arra-forum-parity-');
process.env.ORACLE_DATA_DIR = data;
process.env.ORACLE_DB_PATH = join(data, 'core.db');
const coreDbModule = await import(join(ARRA_DIR, 'src/db/index.ts'));
const { createTenantFetch } = await import(join(ARRA_DIR, 'src/middleware/tenant.ts'));
const { default: coreApi } = await import(join(ARRA_DIR, 'src/routes/forum/routes.gen.ts'));
coreDb(process.env.ORACLE_DB_PATH); // migrated before the module's lazy connection first opens it
coreDbModule.resetDefaultDatabaseForTests(process.env.ORACLE_DB_PATH);
const pluginSqlite = coreDb(join(data, 'plugin.db'));
const plugin = createRouteHandlers(() => pluginSqlite);
const clock = fakeClock();
afterAll(() => { clock.restore(); coreDbModule.closeDb(); });

type Step = { method: string; path: string; body?: unknown; headers?: Record<string, string> };
const ROUTES: [string, RegExp, keyof typeof plugin][] = [
  ['POST', /^\/api\/thread$/, 'threadCreate'], ['GET', /^\/api\/thread\/([^/]+)$/, 'threadGet'],
  ['PATCH', /^\/api\/thread\/([^/]+)\/status$/, 'threadStatus'], ['GET', /^\/api\/threads(\?.*)?$/, 'threadsList'],
];

async function viaCore(s: Step) {
  const res = await createTenantFetch((request: Request) => coreApi.handle(request))(new Request(`http://local${s.path}`, {
    method: s.method, headers: { 'content-type': 'application/json', ...(s.headers ?? {}) }, body: s.body === undefined ? undefined : JSON.stringify(s.body),
  }));
  return { res, text: await res.text() };
}

async function viaPlugin(s: Step) {
  const [, re, name] = ROUTES.find(([m, r]) => m === s.method && r.test(s.path))!;
  const id = s.path.match(re)?.[1];
  const res = await plugin[name](routeCtx(s.method, s.path, s.body, s.headers, id && !id.startsWith('?') ? { id } : {}) as any);
  return { res, text: await res.text() };
}

const SUBSET = ['type', 'on', 'property', 'message', 'summary'];
const subset = (text: string, wrapped = false) => {
  const report = wrapped ? JSON.parse(JSON.parse(text).details.message) : JSON.parse(text);
  return Object.fromEntries(Object.entries(report).filter(([k]) => SUBSET.includes(k)));
};

/** Runs every step on both sides at the same clock tick and compares what comes back. */
async function same(steps: Step[]) {
  for (const s of steps) {
    clock.tick();
    const [a, b] = [await viaCore(s), await viaPlugin(s)];
    const label = `${s.method} ${s.path} ${JSON.stringify(s.body ?? '')}`;
    expect([label, b.res.status]).toEqual([label, a.res.status]);
    if (a.res.status === 422) {
      expect([label, subset(b.text, true)]).toEqual([label, subset(a.text)]);
      expect(JSON.parse(b.text)).toMatchObject({ success: false, error: 'Unprocessable Entity', code: 422 });
    } else {
      expect([label, b.text]).toEqual([label, a.text]);
      expect([label, b.res.headers.get('content-type')]).toEqual([label, a.res.headers.get('content-type')]);
    }
  }
}

describe('POST /api/thread', () => {
  test('creates and appends: titles, roles, string ids, the closed-thread gate and reopen', async () => {
    await same([
      { method: 'POST', path: '/api/thread', body: { message: '  first message  ', title: '  Trimmed title  ' } },
      { method: 'POST', path: '/api/thread', body: { message: 'second', thread_id: 1, role: 'human' } },
      { method: 'POST', path: '/api/thread', body: { message: 'third', thread_id: '1', role: 'claude' } },
      { method: 'POST', path: '/api/thread', body: { message: 'oracle says', thread_id: 1, role: 'oracle' } },
      { method: 'POST', path: '/api/thread', body: { message: 'a title cut from a long message '.repeat(4) } },
      { method: 'PATCH', path: '/api/thread/1/status', body: { status: 'closed' } },
      { method: 'POST', path: '/api/thread', body: { message: 'into closed', thread_id: 1 } },
      { method: 'POST', path: '/api/thread', body: { message: 'into closed, reopen', thread_id: 1, reopen: true } },
      { method: 'POST', path: '/api/thread', body: { message: 'reopen false', thread_id: 1, reopen: false } },
    ]);
  });

  test('refuses: blank, bad role, bad thread id, unknown thread, and bodies the schema rejects', async () => {
    await same([
      { method: 'POST', path: '/api/thread', body: { message: '   ' } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', role: 'robot' } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', thread_id: 'not-a-thread' } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', thread_id: 0 } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', thread_id: 999 } },
      { method: 'POST', path: '/api/thread', body: {} },
      { method: 'POST', path: '/api/thread', body: { message: '' } },
      { method: 'POST', path: '/api/thread', body: { message: 5 } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', thread_id: true } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', title: 7 } },
      { method: 'POST', path: '/api/thread', body: { message: 'x', reopen: 'yes' } },
    ]);
  });
});

describe('GET /api/thread/:id, PATCH /api/thread/:id/status', () => {
  test('read: found, unknown, and the ids that are not ids', async () => {
    await same(['1', '2', '999', '1abc', '0', '-1', '1.5'].map((id) => ({ method: 'GET', path: `/api/thread/${id}` })));
  });

  test('status: every value, a padded value, unknown values, unknown thread, bad ids, bodies the schema rejects', async () => {
    await same([
      ...['pending', 'answered', 'active', ' closed '].map((status) => ({ method: 'PATCH', path: '/api/thread/2/status', body: { status } })),
      { method: 'PATCH', path: '/api/thread/2/status', body: { status: 'done' } },
      { method: 'PATCH', path: '/api/thread/999/status', body: { status: 'closed' } },
      { method: 'PATCH', path: '/api/thread/abc/status', body: { status: 'closed' } },
      { method: 'PATCH', path: '/api/thread/2/status', body: {} },
      { method: 'PATCH', path: '/api/thread/2/status', body: { status: 5 } },
      { method: 'PATCH', path: '/api/thread/2/status', body: { status: '' } },
      { method: 'PATCH', path: '/api/thread/2/status', body: { status: '   ' } },
    ]);
  });
});

describe('GET /api/threads', () => {
  test('list: default, filtered, paged, clamped, and every refusal', async () => {
    await same([
      '', '?status=closed', '?status=pending', '?status=done', '?limit=1', '?limit=1&offset=1', '?limit=1000', '?limit=abc', '?limit=0',
      '?offset=-1', '?offset=10001', '?offset=2', '?limit=', '?status=',
    ].map((q) => ({ method: 'GET', path: `/api/threads${q}` })));
  });
});

describe('tenants', () => {
  test('two tenants: each creates, lists and reads only its own; the other gets 404 on read, append and status', async () => {
    const a = { 'x-oracle-tenant': 'tenant-a' };
    const b = { 'x-oracle-tenant': 'tenant-b' };
    await same([
      { method: 'POST', path: '/api/thread', body: { message: 'from a', title: 'A' }, headers: a },
      { method: 'POST', path: '/api/thread', body: { message: 'from b', title: 'B' }, headers: b },
      { method: 'GET', path: '/api/threads', headers: a }, { method: 'GET', path: '/api/threads', headers: b },
      { method: 'GET', path: '/api/threads' },
      { method: 'GET', path: '/api/thread/8', headers: a }, { method: 'GET', path: '/api/thread/8', headers: b },
      { method: 'POST', path: '/api/thread', body: { message: 'cross', thread_id: 8 }, headers: a },
      { method: 'PATCH', path: '/api/thread/8/status', body: { status: 'closed' }, headers: a },
    ]);
    expect(pluginSqlite.prepare(`SELECT title, tenant_id FROM forum_threads WHERE title IN ('A','B') ORDER BY id`).all()).toEqual([
      { title: 'A', tenant_id: 'tenant-a' }, { title: 'B', tenant_id: 'tenant-b' },
    ]);
  });

  test('the two databases end identical, row for row', () => {
    const core = coreDbModule.sqlite;
    for (const table of ['forum_threads', 'forum_messages']) {
      expect(pluginSqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).toEqual(core.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
    }
  });
});
