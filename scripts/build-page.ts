// Builds the Forum page bundle: ui/forum.page.tsx -> forum.page.mjs (committed: install clones the repo and nothing builds on
// the user's machine). React, react-dom, the router and @arra/ui are the Studio's own copies, so they stay external
// (docs/design/plugin-sdk.md in arra-oracle-v3). `bun scripts/build-page.ts` rewrites it; tests/page.test.ts fails when it is stale.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
export const EXTERNAL = ['react', 'react-dom/client', 'react/jsx-runtime', 'react-router-dom', '@arra/ui'];

export async function buildPage(): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(root, 'ui', 'forum.page.tsx')], target: 'browser', format: 'esm', external: EXTERNAL, minify: true,
    jsx: { runtime: 'automatic', development: false },
  });
  if (!built.success) throw new Error(built.logs.map(String).join('\n'));
  return await built.outputs[0].text();
}

if (import.meta.main) {
  const code = await buildPage();
  writeFileSync(join(root, 'forum.page.mjs'), code);
  console.log(`forum.page.mjs: ${code.length} bytes`);
}
