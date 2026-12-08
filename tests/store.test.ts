// The store's own edges, ported from arra-oracle-v3 tests/forum/handler-edge.test.ts and types-edge.test.ts.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { coreDb, hostFor, tmpDir } from './helpers.ts';
import { forumStore } from '../forum-store.ts';
import { buildIssueUrl, parseIssueUrl } from '../forum-types.ts';

const sqlite = coreDb(join(tmpDir('arra-forum-store-'), 'oracle.db'));
const host = hostFor(sqlite);
const forum = forumStore(host.db, host.tenant);

describe('store', () => {
  test('trims direct writes and keeps zero message metadata', () => {
    const thread = forum.createThread('  Direct title  ', '  tester  ', '  project/repo  ');
    const message = forum.addMessage(thread.id, 'oracle', '  content  ', { author: '  oracle  ', principlesFound: 0, patternsFound: 0, searchQuery: '  q  ' });
    const stored = forum.getMessages(thread.id)[0];
    expect(thread).toMatchObject({ title: 'Direct title', createdBy: 'tester', project: 'project/repo' });
    expect(message).toMatchObject({ content: 'content', author: 'oracle', principlesFound: 0, patternsFound: 0, searchQuery: 'q' });
    expect(stored).toMatchObject({ principlesFound: 0, patternsFound: 0 });
  });

  test('rejects invalid direct input before mutating threads', async () => {
    const before = forum.listThreads().total;
    expect(() => forum.createThread('   ')).toThrow('Thread title must not be blank');
    expect(() => forum.addMessage(0, 'human', 'hello')).toThrow('Thread 0 not found');
    await expect(forum.handleThreadMessage({ message: ' ', role: 'human' })).rejects.toThrow('Message content must not be blank');
    await expect(forum.handleThreadMessage({ message: 'hello', threadId: 0 })).rejects.toThrow('Invalid thread ID');
    expect(forum.listThreads().total).toBe(before);
  });

  test('validates runtime enums and pagination', () => {
    const thread = forum.createThread('runtime guards');
    expect(() => forum.updateThreadStatus(thread.id, 'archived' as any)).toThrow('Invalid thread status');
    expect(() => forum.addMessage(thread.id, 'robot' as any, 'hello')).toThrow('Invalid message role');
    expect(() => forum.listThreads({ status: 'archived' as any })).toThrow('Invalid thread status');
    expect(() => forum.listThreads({ limit: -1 })).toThrow('limit must be an integer between 1 and 100');
    expect(() => forum.listThreads({ offset: 1.5 })).toThrow('offset must be an integer between 0 and 10000');
    expect(forum.listThreads({ limit: 1_000 }).threads.length).toBeLessThanOrEqual(100);
  });

  test('rejects unsafe message metadata before writing', () => {
    const thread = forum.createThread('metadata guards');
    expect(() => forum.addMessage(thread.id, 'oracle', 'bad counts', { principlesFound: -1 })).toThrow('principlesFound must be a non-negative safe integer');
    expect(() => forum.addMessage(thread.id, 'oracle', 'bad counts', { patternsFound: 1.5 })).toThrow('patternsFound must be a non-negative safe integer');
    expect(forum.getMessages(thread.id)).toHaveLength(0);
  });

  test('normalizes invalid legacy enums read from storage', () => {
    const now = Date.now();
    const id = Number(sqlite.prepare(`INSERT INTO forum_threads (title, created_by, status, created_at, updated_at) VALUES ('legacy enum row', 'legacy', 'archived', ?, ?)`).run(now, now).lastInsertRowid);
    sqlite.prepare(`INSERT INTO forum_messages (thread_id, role, content, created_at) VALUES (?, 'robot', 'legacy role', ?)`).run(id, now);
    expect(forum.getThread(id)?.status).toBe('active');
    expect(forum.getMessages(id)[0]?.role).toBe('oracle');
  });

  test('a message touches its thread (updated_at moves), and the author carries the project when run under ghq', async () => {
    const thread = forum.createThread('touch', 'u');
    const before = forum.getThread(thread.id)!.updatedAt;
    await new Promise((r) => setTimeout(r, 3));
    forum.addMessage(thread.id, 'human', 'bump');
    expect(forum.getThread(thread.id)!.updatedAt).toBeGreaterThan(before);
    const withProject = forumStore(host.db, host.tenant, () => 'arra-forum');
    const sent = await withProject.handleThreadMessage({ message: 'hello', role: 'claude', model: 'sonnet' });
    expect(withProject.getMessages(sent.threadId)[0].author).toBe('sonnet@arra-forum');
    expect(withProject.getThread(sent.threadId)?.project).toBe('arra-forum');
  });
});

describe('issue url helpers', () => {
  test('parseIssueUrl accepts github issue urls only, buildIssueUrl rejects blanks and bad numbers', () => {
    expect(parseIssueUrl('https://github.com/Soul-Brews-Studio/arra-forum/issues/12')).toMatchObject({ owner: 'Soul-Brews-Studio', repo: 'arra-forum', issueNumber: 12 });
    for (const bad of ['https://example.com/a/b/issues/1', 'https://github.com/a/b/pull/1', 'https://github.com/a/b/issues/0', 'https://github.com/a/b/issues/1x', 'nope', 'ftp://github.com/a/b/issues/1']) {
      expect(parseIssueUrl(bad)).toBeNull();
    }
    expect(buildIssueUrl('a b', 'c', 3)).toBe('https://github.com/a%20b/c/issues/3');
    expect(() => buildIssueUrl(' ', 'c', 3)).toThrow('owner must not be blank');
    expect(() => buildIssueUrl('a', 'c', 0)).toThrow('issueNumber must be a positive safe integer');
  });
});
