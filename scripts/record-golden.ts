// Records tests/golden/{routes,tools}.json from a core that still has the forum (the arra worktree before the removal).
// Run once, before the forum leaves core:
//   ARRA_DIR=<an arra checkout with src/routes/forum> bun scripts/record-golden.ts
// Every request goes through createApp and the server's fetch wrappers, so the bytes include core's response envelope,
// security headers and error middleware. Time and ids are fixed (a fake clock, a fresh database), so a replay is exact.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARRA_DIR, root } from '../tests/helpers.ts';
import { boot, run } from '../tests/harness.ts';
import { ROUTE_STEPS, TOOL_STEPS } from '../tests/scenario.ts';

const sha = Bun.spawnSync(['git', '-C', ARRA_DIR, 'rev-parse', '--short', 'HEAD']).stdout.toString().trim();
const meta = { recordedFrom: `arra-oracle-v3 ${sha}: the forum routes and tools in core, through createApp and the fetch chain`, clock: 'Date.now fixed at 1790000000000, +1000 ms per step' };
const out = join(root, 'tests', 'golden');
mkdirSync(out, { recursive: true });
const write = (name: string, entries: unknown[]) => writeFileSync(join(out, name), `{\n"meta": ${JSON.stringify(meta)},\n"entries": [\n${entries.map((e) => JSON.stringify(e)).join(',\n')}\n]\n}\n`);

const routes = await boot({ plugin: false });
write('routes.json', await run(ROUTE_STEPS, routes.route));
await routes.stop();
const tools = await boot({ plugin: false });
write('tools.json', await run(TOOL_STEPS, tools.tool));
await tools.stop();
console.log(`recorded ${ROUTE_STEPS.length} requests and ${TOOL_STEPS.length} tool calls from ${sha}`);
process.exit(0);
