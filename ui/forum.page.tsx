/**
 * The Forum page, as a prebuilt bundle (docs/design/plugin-sdk.md, page type B). Ported from arra-oracle-v3
 * frontend/src/pages/forum/ForumPage.tsx: the same layout, the same words, the same request (`GET /api/threads?limit=50`).
 * React, the router and @arra/ui are the Studio's own copies (left external by scripts/build-page.ts); data goes through
 * `host.fetchJson`, which unwraps `{ data }`. Its styles are forum.page.css (the Studio's CSS holds only what the Studio uses).
 */
import { useEffect, useState } from 'react';
import { EmptyState, PageHeader, PageShell, Segmented } from '@arra/ui';
import {
  FORUM_STATUS_OPTIONS, forumEndpointFor, formatForumDate, normalizeThreads, statusCounts, statusTone,
  type ForumStatusFilter, type ForumThreadSummary, type ForumThreadsResponse,
} from './forum-model';

type PageState = 'loading' | 'ready' | 'error';
type Host = { fetchJson<T>(path: string): Promise<T>; api(path: string): string };
const STATUS_ITEMS = FORUM_STATUS_OPTIONS.map((key) => ({ key, label: key }));

function Stat({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className="fm-stat">
      <p className="fm-label">{label}</p>
      <p className="fm-stat-value">{value}</p>
      <p className="fm-stat-detail">{detail}</p>
    </div>
  );
}

function ThreadCard({ thread, host }: { thread: ForumThreadSummary; host: Host }) {
  return (
    <article className="fm-card" aria-label={`Forum thread ${thread.id}`}>
      <div className="fm-card-head">
        <div className="fm-card-title">
          <p className="fm-label">Thread #{thread.id}</p>
          <h3>{thread.title}</h3>
        </div>
        <span className={`fm-badge ${statusTone(thread.status)}`}>{thread.status}</span>
      </div>
      <dl className="fm-facts">
        <div><dt>Messages</dt><dd>{thread.message_count}</dd></div>
        <div><dt>Created</dt><dd>{formatForumDate(thread.created_at)}</dd></div>
        <div>
          <dt>API</dt>
          <dd><a className="fm-link" href={host.api(`/api/thread/${thread.id}`)} target="_blank" rel="noreferrer">/api/thread/{thread.id}</a></dd>
        </div>
      </dl>
      {thread.issue_url && (
        <a className="fm-link fm-issue" href={thread.issue_url} rel="noreferrer" target="_blank">Linked issue: {thread.issue_url}</a>
      )}
    </article>
  );
}

function ForumPage({ host }: { host: Host }) {
  const [status, setStatus] = useState<ForumStatusFilter>('all');
  const [threads, setThreads] = useState<ForumThreadSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<PageState>('loading');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setError('');
    host.fetchJson<Partial<ForumThreadsResponse>>(forumEndpointFor(status))
      .then((body) => {
        if (cancelled) return;
        const page = normalizeThreads(body);
        setThreads(page.threads);
        setTotal(page.total);
        setState('ready');
      })
      .catch((cause) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setState('error');
      });
    return () => { cancelled = true; };
  }, [host, status]);

  const counts = statusCounts(threads);
  return (
    <PageShell width="reading">
      <PageHeader
        title="Forum"
        subtitle="Operational threads between oracles and people"
        actions={<Segmented label="Thread status" items={STATUS_ITEMS} value={status} onChange={(key: string) => setStatus(key as ForumStatusFilter)} />}
      />
      <section className="fm-summary" aria-label="Forum summary">
        <Stat label="Threads" value={state === 'loading' ? '…' : total} detail="total from the backend" />
        <Stat label="Active" value={counts.active} detail="open conversations" />
        <Stat label="Pending" value={counts.pending} detail="waiting on follow-up" />
        <Stat label="Answered" value={counts.answered} detail="resolved by Oracle" />
        <Stat label="Closed" value={counts.closed} detail="archived threads" />
      </section>
      <p className="fm-endpoint">GET {forumEndpointFor(status)}</p>
      {state === 'error' && <p className="fm-error">{error}</p>}
      {state === 'loading' ? (
        <div className="fm-loading">Loading forum threads…</div>
      ) : threads.length ? (
        <div className="fm-list">{threads.map((thread) => <ThreadCard key={thread.id} thread={thread} host={host} />)}</div>
      ) : state === 'ready' ? (
        <EmptyState title="No forum threads">
          {status === 'all' ? 'Threads appear here once an oracle opens one with oracle_thread.' : `No ${status} threads.`}
        </EmptyState>
      ) : null}
    </PageShell>
  );
}

export default { name: 'forum', Page: ForumPage };
