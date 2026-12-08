// Shared by the tests: where arra's source is, and a staged copy of this plugin the real loader can scan.
import { Database } from 'bun:sqlite';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const root = join(import.meta.dir, '..');
export const manifest = JSON.parse(await Bun.file(join(root, 'plugin.json')).text());

/** ARRA_DIR: a checkout of arra-oracle-v3 with node_modules. Default: the sibling folder (the ghq layout). */
export const ARRA_DIR = process.env.ARRA_DIR ?? join(root, '..', 'arra-oracle-v3');

/** Import a module of arra by its path under src/. Fails loudly, because a skipped contract test proves nothing. */
export async function arra<T = any>(file: string): Promise<T> {
  const path = join(ARRA_DIR, 'src', file);
  if (!existsSync(path)) throw new Error(`arra source not found at ${path}: set ARRA_DIR to a checkout of Soul-Brews-Studio/arra-oracle-v3 (with node_modules)`);
  return import(path);
}

const staged: string[] = [];
process.on('exit', () => { for (const dir of staged) rmSync(dir, { recursive: true, force: true }); });

/** Copy this plugin to <tmp>/<name>, the layout the loader scans (a symlink out of the scanned dir is refused), and let `edit` change the copy. */
export function stage(edit?: (dir: string) => void): { base: string; dir: string } {
  const base = mkdtempSync(join(tmpdir(), 'arra-plugin-contract-'));
  staged.push(base);
  const dir = join(base, manifest.name);
  cpSync(root, dir, { recursive: true, filter: (src) => !/(^|\/)(\.git|node_modules|tests)(\/|$)/.test(src.slice(root.length)) });
  edit?.(dir);
  return { base, dir };
}

// ---- the forum's own helpers: a database built by core's migrations, a clock, and the two ways of asking a route ----

const arraRequire = createRequire(join(ARRA_DIR, 'package.json'));
/** A package from ARRA_DIR's node_modules (drizzle-orm, elysia): the plugin repo has none of its own. */
export const fromArra = <T = any>(name: string): T => arraRequire(name);

/** A sqlite file built by core's whole migration journal, with foreign keys ON as the server sets them. */
export function coreDb(path: string): Database {
  const sqlite = new Database(path);
  sqlite.run('PRAGMA foreign_keys = ON');
  const { drizzle } = fromArra('drizzle-orm/bun-sqlite');
  const { migrate } = fromArra('drizzle-orm/bun-sqlite/migrator');
  migrate(drizzle(sqlite), { migrationsFolder: join(ARRA_DIR, 'src/db/migrations') });
  return sqlite;
}

export const tmpDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  staged.push(dir);
  return dir;
};

/** Two threads with a message each, like the live database (ids 1 and 2, closed), so an adoption has rows to lose. */
export function seedLive(sqlite: Database): void {
  const at = 1_780_000_000_000;
  for (const [i, title] of ['first thread', 'second thread'].entries()) {
    sqlite.prepare(`INSERT INTO forum_threads (title, created_by, status, project, created_at, updated_at) VALUES (?, 'user@arra-oracle-v3', 'closed', 'arra-oracle-v3', ?, ?)`).run(title, at + i, at + i);
    sqlite.prepare(`INSERT INTO forum_messages (thread_id, role, content, author, created_at) VALUES (?, 'human', ?, 'user@arra-oracle-v3', ?)`).run(i + 1, `hello in ${title}`, at + i);
  }
}

/** A clock both sides share: Date.now() answers the same value to core and to the plugin until `tick()`. */
export function fakeClock(start = 1_790_000_000_000) {
  const real = Date.now;
  let now = start;
  Date.now = () => now;
  return { tick: () => (now += 1000), restore: () => { Date.now = real; } };
}

/** What a plugin route handler gets from the loader for a request (see unified-loader.ts apiRoute). */
export function routeCtx(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, params: Record<string, string> = {}) {
  const url = new URL(`http://local${path}`);
  const request = new Request(url, { method, headers: { 'content-type': 'application/json', ...headers } });
  return { source: 'api', plugin: 'forum', request, params, query: Object.fromEntries(url.searchParams), body, args: body ?? Object.fromEntries(url.searchParams) };
}

// ---- a host for the unit tests: what ctx.host.db and ctx.host.tenant are, on a plain sqlite file ----

/** The same four calls as core's `host.db` (src/plugins/sdk/db.ts), minus the ownership guard and `query_only`: no core needed. */
export function hostDb(sqlite: Database) {
  const db = {
    all: (sql: string, params: unknown[] = []) => sqlite.query(sql).all(...(params as any[])),
    get: (sql: string, params: unknown[] = []) => sqlite.query(sql).get(...(params as any[])) ?? null,
    run: (sql: string, params: unknown[] = []) => sqlite.query(sql).run(...(params as any[])),
    transaction: <T>(fn: (inner: typeof db) => T): T => sqlite.transaction(() => fn(db))(),
  };
  return db as any;
}

/** `host.tenant` for a caller that is `tenantId` (or nobody): the clause, the id and the default core's tenantSql / activeTenantId give. */
export function hostTenant(tenantId?: string) {
  return {
    id: () => tenantId ?? 'default',
    where: (alias = 'd') => (tenantId ? { clause: `AND ${alias}.tenant_id = ?`, params: [tenantId] } : { clause: '', params: [] }),
    dataPath: (p: string) => p,
  } as any;
}

/** A `ctx.host` with what the forum asks for (plugin.json host.needs): db and tenant. */
export const hostFor = (sqlite: Database, tenantId?: string) => ({ db: hostDb(sqlite), tenant: hostTenant(tenantId) }) as any;
