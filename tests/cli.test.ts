// arra's own CLI commands `arra-cli thread <id>` and `arra-cli threads` (cli/src/plugins/thread*, threads*) call
// /api/thread/:id and /api/threads over HTTP and read `thread`, `messages`, `threads` and `total` off the body. They keep
// working when the plugin serves those URLs: this runs the real handlers against the real server chain, redirect included.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ARRA_DIR } from './helpers.ts';
import { boot } from './harness.ts';

let app: Awaited<ReturnType<typeof boot>>;
const realFetch = globalThis.fetch;
const BASE = 'http://forum.test';

/** `fetch` to BASE goes into the server chain, and the 308 core's /api -> /api/v1 rewrite answers is followed by hand. */
async function viaServer(input: any, init?: RequestInit): Promise<Response> {
  let url = String(input);
  for (let hops = 0; hops < 3; hops++) {
    const res = await app.serve(new Request(url, init));
    if (res.status !== 308) return res;
    url = new URL(res.headers.get('location')!, url).toString();
  }
  throw new Error('too many redirects');
}

beforeAll(async () => {
  app = await boot({ plugin: true });
  process.env.ORACLE_API = BASE;
  globalThis.fetch = ((input: any, init?: RequestInit) => (String(input).startsWith(BASE) ? viaServer(input, init) : realFetch(input, init))) as typeof fetch;
});
afterAll(async () => { globalThis.fetch = realFetch; delete process.env.ORACLE_API; await app.stop(); });

const cli = async (name: string, args: string[]) => {
  const handler = (await import(join(ARRA_DIR, 'cli/src/plugins', name, 'index.ts'))).default;
  return await handler({ source: 'cli', args });
};

describe('arra-cli thread and threads against the plugin', () => {
  test('threads lists what was sent, with the status filter, the total and the count line', async () => {
    await app.route({ method: 'POST', path: '/api/v1/thread', body: { message: 'hello from cli test', title: 'cli thread' } });
    await app.route({ method: 'POST', path: '/api/v1/thread', body: { message: 'second', title: 'cli second' } });
    await app.route({ method: 'PATCH', path: '/api/v1/thread/2/status', body: { status: 'closed' } });
    const all = await cli('threads', []);
    expect(all.ok).toBe(true);
    expect(all.output).toContain('2 threads (showing 2):');
    expect(all.output).toContain('[1] cli thread');
    expect(all.output).toContain('status: pending  messages: 1');
    const closed = await cli('threads', ['--status', 'closed', '--limit', '5']);
    expect(closed.output).toContain('1 threads (showing 1):');
    expect(closed.output).toContain('[2] cli second');
    expect((await cli('threads', ['--status', 'archived'])).ok).toBe(false);
  });

  test('thread <id> prints the thread, its status and its messages; an unknown id is "Thread not found"', async () => {
    const one = await cli('thread', ['1']);
    expect(one.ok).toBe(true);
    expect(one.output).toContain('Thread [1] cli thread');
    expect(one.output).toContain('status: pending');
    expect(one.output).toContain('Messages (1):');
    expect(one.output).toContain('hello from cli test');
    expect(await cli('thread', ['999'])).toMatchObject({ ok: false, error: 'Thread not found: 999' });
    expect(await cli('thread', [])).toMatchObject({ ok: false, error: 'Usage: arra-cli thread <id>' });
  });
});
