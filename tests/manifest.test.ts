// The shape of plugin.json: the same four URLs and four tool names as core, the same flags, and the db block that adopts.
import { describe, expect, test } from 'bun:test';
import { manifest } from './helpers.ts';

describe('plugin.json shape', () => {
  test('identity: the catalog name `forum`, a semver version, a description, tier standard like the built-in', () => {
    expect(manifest.name).toBe('forum');
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(manifest.description.length).toBeGreaterThan(20);
    expect(manifest.description.length).toBeLessThanOrEqual(500);
    expect(manifest.tier).toBe('standard');
  });

  test('the four old URLs, with the old methods, each to one handler', () => {
    expect(manifest.apiRoutes.map((r: any) => `${r.methods.join(',')} ${r.path} ${r.handler}`)).toEqual([
      'POST /api/thread threadCreate',
      'GET /api/thread/:id threadGet',
      'PATCH /api/thread/:id/status threadStatus',
      'GET /api/threads threadsList',
    ]);
  });

  test('the four old tool names in the old group, read-only exactly where core says, on by default', () => {
    expect(manifest.mcpTools.map((t: any) => [t.name, t.group, t.readOnly, t.enabledByDefault])).toEqual([
      ['oracle_thread', 'forum', false, true],
      ['oracle_threads', 'forum', true, true],
      ['oracle_thread_read', 'forum', true, true],
      ['oracle_thread_update', 'forum', false, true],
    ]);
    for (const t of manifest.mcpTools) expect(t.inputSchema.type).toBe('object');
  });

  test('the Forum page and its tab are core\'s: /forum in the workspace section, the label and the order of the built-in def', () => {
    expect(manifest.pages).toEqual([{ path: '/forum', bundle: 'forum.page.mjs', css: 'forum.page.css' }]);
    expect(manifest.menu).toEqual([{ section: 'workspace', label: 'Forum', path: '/forum', order: 10 }]);
  });

  test('db: owns and adopts the two tables core has, and nothing else', () => {
    expect(manifest.db).toEqual({ migrations: './migrations', tables: ['forum_threads', 'forum_messages'], adopts: ['forum_threads', 'forum_messages'] });
  });
});
