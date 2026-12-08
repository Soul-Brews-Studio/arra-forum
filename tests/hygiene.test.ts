// The rules every plugin repo keeps: files within 250 lines, no import of arra's own source, and a manifest that names
// only files that exist and handlers that index.ts exports.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { manifest, root } from './helpers.ts';

// tests/golden holds recordings of core's answers, as the gate (scripts/plugin-split-gate.ts) also skips them
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name === 'node_modules' || e.name === 'golden' || e.name.startsWith('.') && e.name !== '.github' ? [] : e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);
const all = files(root);
const text = (f: string) => readFileSync(f, 'utf8');
const source = all.filter((f) => /\.(ts|tsx|mjs)$/.test(f));

describe('files stay within 250 lines', () => {
  test.each(all.filter((f) => /\.(mjs|ts|md|json|ya?ml|sql)$|justfile$/.test(f)).map((f) => [f.slice(root.length + 1), f]))('%s', (_n, f) => {
    expect(text(f as string).split('\n').length).toBeLessThanOrEqual(250);
  });
});

describe('no core imports', () => {
  test('no file imports arra\'s source (@/..., @tools/..., ../arra-oracle-v3), and the server files import no package', () => {
    for (const f of source.filter((x) => !x.includes('/tests/') && !x.includes('/scripts/'))) {
      const code = text(f).replace(/\/\/.*$/gm, '');
      expect(code).not.toMatch(/from\s+['"](@\/|@tools\/|@tests\/|[./]*\/?arra-oracle-v3)/);
      // a plugin folder has no node_modules: only bun:, node: and its own files resolve. The page source (ui/) is built into a
      // bundle whose react, router and @arra/ui are the Studio's own copies, so those five names are the only others it may import.
      const allowed = f.includes('/ui/') ? /^(bun:|node:|\.\/|react$|react\/jsx-runtime$|react-router-dom$|@arra\/ui$)/ : /^(bun:|node:|\.\/)/;
      for (const m of code.matchAll(/from\s+['"]([^'"]+)['"]/g)) expect(m[1]).toMatch(allowed);
    }
  });
});

describe('plugin.json matches the files', () => {
  test('entry and the migrations folder with its journal exist, and every .sql file is in the journal', () => {
    expect(existsSync(join(root, manifest.entry))).toBe(true);
    const journal = JSON.parse(text(join(root, manifest.db.migrations, 'meta/_journal.json')));
    const sql = readdirSync(join(root, manifest.db.migrations)).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();
    expect(journal.entries.map((e: any) => e.tag).sort()).toEqual(sql);
  });

  test('every handler the manifest names is a named function export of the entry, and the entry has no default export', async () => {
    const mod = await import(join(root, manifest.entry));
    const handlers = [...manifest.apiRoutes.map((r: any) => r.handler), ...manifest.mcpTools.map((t: any) => t.handler)];
    expect(handlers.length).toBe(8);
    for (const h of handlers) expect(typeof mod[h]).toBe('function');
    expect('default' in mod).toBe(false);
  });

  test('`provides` is left to be derived, and the page files the manifest names exist', () => {
    expect('provides' in manifest).toBe(false);
    for (const page of manifest.pages) {
      expect(existsSync(join(root, page.bundle))).toBe(true);
      expect(existsSync(join(root, page.css))).toBe(true);
    }
  });
});
