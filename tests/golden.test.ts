// The plugin answers what core's forum answered. tests/golden/{routes,tools}.json were recorded from core with its forum
// still in it (scripts/record-golden.ts), through createApp and the server's fetch wrappers; here the same steps run
// against a real arra with this folder loaded by the real loader and core's forum off. Status, headers and bytes are equal;
// the one thing that cannot be (a random request id in an error body) is masked on both sides.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { root } from './helpers.ts';
import { boot, run, type Seen } from './harness.ts';
import { ROUTE_STEPS, TOOL_STEPS } from './scenario.ts';

const golden = async (name: string) => JSON.parse(await Bun.file(join(root, 'tests', 'golden', name)).text()).entries as { step: any; seen: any }[];
const mask = (text: string) => text.replace(/"correlationId":\s*"[^"]*"/g, '"correlationId":"X"');
/** Core's own 4xx answers (error middleware) never carried these two; core's route guard (#3152) puts them on every plugin answer. */
const GUARD_EXTRAS = ['cache-control', 'referrer-policy'];
const sameHeaders = (got: Record<string, string>, want: Record<string, string>) => {
  const extra = Object.keys(got).filter((k) => !(k in want));
  return extra.every((k) => GUARD_EXTRAS.includes(k)) && Object.entries(want).every(([k, v]) => got[k] === v);
};
/**
 * Two things core's own routes did that a plugin route does not get, both in arra's plugin plumbing and not in this folder
 * (README, Notes): a body that is not JSON answers the text `Bad Request` where core answered its 400 envelope (a plugin route
 * has no error middleware), and the 405 for a wrong method lists HEAD beside GET and is `application/json;charset=utf-8`.
 * The status is core's in every case. When arra closes either gap, the step moves out of this list and the test says so.
 */
const HOST_GAPS: Record<string, (got: Seen, want: Seen) => boolean> = {
  'not-json': (got, want) => got.status === want.status && got.body === 'Bad Request' && JSON.parse(want.body).error === 'Bad Request',
  'wrong-method': (got, want) => got.status === 405 && want.status === 405
    && got.body.replace('"GET","HEAD"', '"GET"') === want.body && got.headers['content-type'] === 'application/json;charset=utf-8',
};
const gapOf = (step: any) => (step.raw !== undefined && !step.raw.startsWith('[') && !['null', '"text"', '7', 'true', '"closed"'].includes(step.raw) ? 'not-json' : step.method === 'DELETE' || step.method === 'PUT' ? 'wrong-method' : '');
const label = (step: any) => `${step.method ?? step.tool} ${step.path ?? ''} ${JSON.stringify(step.body ?? step.raw ?? step.args ?? '')} ${JSON.stringify(step.headers ?? {})}`;

// One app, one fresh database per recording: the recorder booted core twice (routes, then tools), and so does this.
let app: Awaited<ReturnType<typeof boot>>;
const fresh = () => { beforeAll(async () => { app = await boot({ plugin: true }); }); afterAll(() => app.stop()); };

describe('routes: the plugin is what answers, and the status, headers and bytes are core\'s', () => {
  fresh();

  test('loaded with no warning, status ok, four routes and four tools', () => {
    expect(app.warnings).toEqual([]);
    expect(app.runtime.pluginStatuses()).toEqual([{ name: 'forum', status: 'ok' }]);
    expect(app.runtime.routes.length).toBe(4);
    expect(app.runtime.mcpTools.map((t: any) => t.name).sort()).toEqual(['oracle_thread', 'oracle_thread_read', 'oracle_thread_update', 'oracle_threads']);
  });

  test('the recording covers every step of the scenario, in order', async () => {
    expect((await golden('routes.json')).map((e) => e.step)).toEqual(JSON.parse(JSON.stringify(ROUTE_STEPS)));
  });

  test('every request answers as core did', async () => {
    const recorded = await golden('routes.json');
    const seen = await run(ROUTE_STEPS, app.route);
    const gaps: string[] = [];
    const diffs = seen.flatMap(({ step, seen: got }, i) => {
      const want = recorded[i].seen;
      const same = got.status === want.status && sameHeaders(got.headers, want.headers) && mask(got.body) === mask(want.body);
      if (same) return [];
      if (HOST_GAPS[gapOf(step)]?.(got, want)) { gaps.push(label(step)); return []; }
      return [{ step: label(step), got: { ...got, body: mask(got.body) }, want: { ...want, body: mask(want.body) } }];
    });
    expect(diffs).toEqual([]);
    expect(gaps.length).toBe(5); // 3 bodies that are not JSON, 2 wrong methods: if arra fixes one, this count drops and the entry above goes
  });
});

describe('tools: the same ToolResponse, byte for byte', () => {
  fresh();
  test('the recording covers every step of the scenario, in order', async () => {
    expect((await golden('tools.json')).map((e) => e.step)).toEqual(JSON.parse(JSON.stringify(TOOL_STEPS)));
  });

  test('every call answers as core did', async () => {
    const recorded = await golden('tools.json');
    const seen = await run(TOOL_STEPS, app.tool);
    const diffs = seen.flatMap(({ step, seen: got }, i) => (JSON.stringify(got) === JSON.stringify(recorded[i].seen) ? [] : [{ step: label(step), got, want: recorded[i].seen }]));
    expect(diffs).toEqual([]);
  });
});
