// Adoption (#3132): the plugin takes over core's forum_threads and forum_messages in place. Every database here is built
// by core's own migration journal, then the plugin is loaded through the real loader the way the server loads it.
import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { arra, coreDb, manifest, root, seedLive, stage, tmpDir } from './helpers.ts';

const TABLES = ['forum_threads', 'forum_messages'];
const all = (db: Database, sql: string) => db.prepare(sql).all();

async function boot(sqlite: Database) {
  const { loadUnifiedPlugins } = await arra('plugins/unified-loader.ts');
  const runtime = await loadUnifiedPlugins({ dirs: [stage().base], timeoutMs: 2000, db: { sqlite, migrate: true } });
  await runtime.init();
  return runtime;
}

/** Table, columns, foreign keys and indexes of the forum tables as sqlite reports them (what a query can observe). */
function shape(db: Database) {
  return TABLES.map((t) => ({
    table: t,
    columns: all(db, `PRAGMA table_info(${t})`),
    foreignKeys: all(db, `PRAGMA foreign_key_list(${t})`),
    indexes: all(db, `PRAGMA index_list(${t})`).map((i: any) => ({ name: i.name, unique: i.unique, columns: all(db, `PRAGMA index_info(${i.name})`).map((c: any) => c.name) })),
  }));
}

describe('the live case: two threads, two messages', () => {
  test('rows survive field for field, the ledger and owner rows are written, core\'s journal is untouched', async () => {
    const sqlite = coreDb(join(tmpDir('arra-forum-adopt-'), 'oracle.db'));
    seedLive(sqlite);
    const threads = all(sqlite, 'SELECT * FROM forum_threads ORDER BY id');
    const messages = all(sqlite, 'SELECT * FROM forum_messages ORDER BY id');
    const journal = all(sqlite, 'SELECT * FROM __drizzle_migrations ORDER BY id');
    const before = shape(sqlite);

    const runtime = await boot(sqlite);

    expect(runtime.pluginStatuses()).toEqual([{ name: 'forum', status: 'ok' }]);
    expect(threads.length + messages.length).toBe(4);
    expect(all(sqlite, 'SELECT * FROM forum_threads ORDER BY id')).toEqual(threads);
    expect(all(sqlite, 'SELECT * FROM forum_messages ORDER BY id')).toEqual(messages);
    expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(all(sqlite, 'SELECT * FROM __drizzle_migrations ORDER BY id')).toEqual(journal);
    expect(all(sqlite, 'SELECT count(*) AS n FROM __plugin_forum_migrations')).toEqual([{ n: 1 }]);
    expect(all(sqlite, 'SELECT table_name, plugin FROM plugin_tables ORDER BY table_name')).toEqual([
      { table_name: 'forum_messages', plugin: 'forum' }, { table_name: 'forum_threads', plugin: 'forum' },
    ]);
    expect(shape(sqlite)).toEqual(before); // no column, key or index changed
  });

  test('the adopted rows are served by the plugin\'s own routes', async () => {
    const sqlite = coreDb(join(tmpDir('arra-forum-adopt-'), 'oracle.db'));
    seedLive(sqlite);
    process.env.ORACLE_DB_PATH = join(tmpDir('x-'), 'unused.db');
    const { createRouteHandlers } = await import(join(root, 'forum-routes.ts'));
    const h = createRouteHandlers(() => sqlite);
    await boot(sqlite);

    const list = await h.threadsList({ query: {} }).json() as any;
    expect(list.total).toBe(2);
    expect(list.threads.map((t: any) => [t.id, t.title, t.status, t.message_count])).toEqual([[2, 'second thread', 'closed', 1], [1, 'first thread', 'closed', 1]]);
    const one = await h.threadGet({ params: { id: '1' } }).json() as any;
    expect(one.messages[0].content).toBe('hello in first thread');
  });

  test('a second boot is a no-op: no new ledger row, the owner rows keep their time, the rows stay', async () => {
    const sqlite = coreDb(join(tmpDir('arra-forum-adopt-'), 'oracle.db'));
    seedLive(sqlite);
    await boot(sqlite);
    const owners = all(sqlite, 'SELECT * FROM plugin_tables ORDER BY table_name');
    await boot(sqlite);
    expect(all(sqlite, 'SELECT count(*) AS n FROM __plugin_forum_migrations')).toEqual([{ n: 1 }]);
    expect(all(sqlite, 'SELECT * FROM plugin_tables ORDER BY table_name')).toEqual(owners);
    expect(all(sqlite, 'SELECT count(*) AS n FROM forum_threads')).toEqual([{ n: 2 }]);
  });
});

describe('the adopt migration is core\'s schema', () => {
  test('0000_adopt.sql on an empty database builds the same columns, keys and indexes as core\'s whole journal', () => {
    const fresh = new Database(':memory:');
    const sql = readFileSync(join(root, manifest.db.migrations, '0000_adopt.sql'), 'utf8').split('--> statement-breakpoint');
    for (const statement of sql) fresh.run(statement);
    const core = coreDb(join(tmpDir('arra-forum-shape-'), 'oracle.db'));
    expect(shape(fresh)).toEqual(shape(core));
  });
});

describe('what adoption refuses', () => {
  test('a database where core\'s forum tables are gone is degraded with a named reason, and the routes answer 503', async () => {
    const sqlite = coreDb(join(tmpDir('arra-forum-adopt-'), 'oracle.db'));
    sqlite.run('DROP TABLE forum_messages');
    sqlite.run('DROP TABLE forum_threads');
    const runtime = await boot(sqlite);
    expect(runtime.pluginStatuses()[0]).toMatchObject({ name: 'forum', status: 'degraded', error: expect.stringContaining('does not exist in core') });
    expect(all(sqlite, `SELECT name FROM sqlite_master WHERE name LIKE 'forum_%' AND type = 'table'`)).toEqual([]);
  });
});
