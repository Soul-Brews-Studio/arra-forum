// Ported from arra-oracle-v3 tests/http/threads/edge-cases.test.ts (deleted with the forum): the three behaviours it pinned,
// now through the whole server chain with the plugin serving the routes.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { boot } from './harness.ts';

let app: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => { app = await boot({ plugin: true }); });
afterAll(() => app.stop());

const call = async (method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
  const res = await app.route({ method, path: `/api/v1${path}`, body, headers });
  return { status: res.status, json: JSON.parse(res.body) as Record<string, any> };
};

describe('thread HTTP edge cases', () => {
  test('send/list/read/update stay scoped to the active tenant', async () => {
    const [a, b] = [{ 'x-oracle-tenant': 'thread-edge-a' }, { 'x-oracle-tenant': 'thread-edge-b' }];
    const created = await call('POST', '/thread', { message: 'tenant-scoped message', title: 'tenant scoped' }, a);
    expect(created.status).toBe(200);
    const id = created.json.thread_id as number;
    expect((await call('GET', `/thread/${id}`, undefined, b)).status).toBe(404);
    expect((await call('GET', '/threads?limit=5', undefined, b)).json.threads.map((t: any) => t.id)).not.toContain(id);
    expect((await call('PATCH', `/thread/${id}/status`, { status: 'closed' }, b)).status).toBe(404);
    expect((await call('PATCH', `/thread/${id}/status`, { status: 'closed' }, a)).status).toBe(200);
  });

  test('continuing a closed thread requires explicit reopen intent', async () => {
    const id = (await call('POST', '/thread', { message: 'close me', title: 'closed gate' })).json.thread_id as number;
    expect((await call('PATCH', `/thread/${id}/status`, { status: 'closed' })).status).toBe(200);
    const blocked = await call('POST', '/thread', { thread_id: id, message: 'should not reopen implicitly' });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error).toContain('reopen=true');
    const reopened = await call('POST', '/thread', { thread_id: String(id), message: 'explicit reopen', reopen: true });
    expect(reopened.status).toBe(200);
    expect(reopened.json.status).toBe('pending');
    const read = (await call('GET', `/thread/${id}`)).json;
    expect(read.messages.map((m: any) => m.content)).toEqual(['close me', 'explicit reopen']);
  });

  test('send/list/read/update reject malformed edge inputs', async () => {
    const status = async (...args: Parameters<typeof call>) => (await call(...args)).status;
    expect(await status('POST', '/thread', { message: '   ' })).toBe(400);
    expect(await status('POST', '/thread', { message: 'bad id', thread_id: 0 })).toBe(400);
    expect(await status('POST', '/thread', { message: 'missing id', thread_id: 999999 })).toBe(404);
    expect(await status('GET', '/threads?status=open')).toBe(400);
    expect(await status('GET', '/threads?limit=0')).toBe(400);
    expect(await status('GET', '/threads?offset=NaN')).toBe(400);
    expect(await status('GET', '/thread/not-a-number')).toBe(400);
    expect(await status('PATCH', '/thread/0/status', { status: 'closed' })).toBe(400);
    expect(await status('PATCH', '/thread/999999/status', { status: 'closed' })).toBe(404);
  });
});
