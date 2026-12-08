// The Forum page bundle: the view-model ported from arra-oracle-v3 (tests/forumModel.test.ts, deleted with the page), and the
// checks that stand in for a browser here: the committed bundle is what the source builds, it leaves the Studio's modules
// external (a bundle with its own React breaks every hook), and every class the page uses has a rule in its stylesheet.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPage, EXTERNAL } from '../scripts/build-page.ts';
import { forumEndpointFor, forumThreadsQuery, formatForumDate, normalizeThreads, statusCounts, statusTone, toThread } from '../ui/forum-model.ts';
import { root } from './helpers.ts';

describe('view-model (ported)', () => {
  test('toThread coerces ids, titles and counts, and rejects unusable rows', () => {
    expect(toThread({ id: '7', title: ' ', message_count: '3', created_at: 'x' })).toEqual({ id: 7, title: 'Thread 7', status: 'active', message_count: 3, created_at: 'x', issue_url: null });
    expect(toThread({ id: 'abc' })).toBeNull();
    expect(toThread(null)).toBeNull();
  });

  test('normalizeThreads drops bad rows and falls back to the row count for total', () => {
    expect(normalizeThreads({ threads: [{ id: 1 }, { id: 'x' }] as never })).toMatchObject({ total: 1 });
    expect(normalizeThreads(null)).toEqual({ threads: [], total: 0 });
  });

  test('the query defaults to limit=50 and adds status when given; the endpoint shown is the endpoint asked', () => {
    expect(forumThreadsQuery()).toBe('limit=50');
    expect(forumThreadsQuery({ status: 'pending', offset: 10 })).toBe('limit=50&offset=10&status=pending');
    expect(forumEndpointFor('all')).toBe('/api/threads?limit=50');
    expect(forumEndpointFor('closed')).toBe('/api/threads?limit=50&status=closed');
  });

  test('status tones (css classes now) and the date fallback', () => {
    expect(statusTone('answered')).toBe('fm-tone-success');
    expect(statusTone('closed')).toBe('fm-tone-muted');
    expect(statusTone('weird')).toBe('fm-tone-error');
    expect(formatForumDate('')).toBe('unknown');
    expect(formatForumDate('nope')).toBe('unknown');
  });

  test('statusCounts ignores unknown statuses', () => {
    const rows = ['active', 'active', 'closed', 'other'].map((status, id) => ({ id, title: 't', status, message_count: 0, created_at: '' }));
    expect(statusCounts(rows)).toEqual({ active: 2, answered: 0, pending: 0, closed: 1 });
  });
});

describe('the bundle', () => {
  test('forum.page.mjs is what `bun scripts/build-page.ts` builds from ui/ (rebuild it after a change)', async () => {
    expect(readFileSync(join(root, 'forum.page.mjs'), 'utf8')).toBe(await buildPage());
  });

  test('it imports only the five modules the Studio lends, and carries no React of its own', () => {
    const code = readFileSync(join(root, 'forum.page.mjs'), 'utf8');
    const imports = [...code.matchAll(/(?:from|import)\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const name of imports) expect(EXTERNAL).toContain(name);
    expect(code).not.toContain('__SECRET_INTERNALS');
    expect(code).toMatch(/export\s*\{[^}]*as default[^}]*\}|export default/);
  });

  test('every fm- class the page and the model use has a rule in forum.page.css', () => {
    const used = new Set([...(readFileSync(join(root, 'ui', 'forum.page.tsx'), 'utf8') + readFileSync(join(root, 'ui', 'forum-model.ts'), 'utf8')).matchAll(/\bfm-[a-z-]+/g)].map((m) => m[0]));
    const css = readFileSync(join(root, 'forum.page.css'), 'utf8');
    const missing = [...used].filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(css));
    expect(missing).toEqual([]);
    expect(used.size).toBeGreaterThan(15);
  });
});
