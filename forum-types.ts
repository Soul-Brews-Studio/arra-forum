// Forum types: the thread and message shapes, and the two GitHub issue URL helpers.
// Copied from arra-oracle-v3 src/forum/types.ts (the MCP-tool and config interfaces nothing used are left out).

export type ThreadStatus = 'active' | 'answered' | 'pending' | 'closed';
export type MessageRole = 'human' | 'oracle' | 'claude';

export interface ForumThread {
  id: number;
  title: string;
  createdBy: string;
  status: ThreadStatus;
  issueUrl?: string;
  issueNumber?: number;
  project?: string;
  createdAt: number;
  updatedAt: number;
  syncedAt?: number;
}

export interface ForumMessage {
  id: number;
  threadId: number;
  role: MessageRole;
  content: string;
  author?: string;
  principlesFound?: number;
  patternsFound?: number;
  searchQuery?: string;
  commentId?: number;
  createdAt: number;
}

export interface OracleThreadInput {
  message: string;
  threadId?: number;
  title?: string;
  role?: MessageRole;
  model?: string;
}

export interface OracleThreadOutput {
  threadId: number;
  messageId: number;
  oracleResponse?: { content: string; principlesFound: number; patternsFound: number };
  status: ThreadStatus;
  issueUrl?: string;
}

export interface ParsedIssueUrl {
  owner: string;
  repo: string;
  issueNumber: number;
  url: string;
}

function cleanUrlPart(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} must not be blank`);
  return encodeURIComponent(trimmed);
}

export function parseIssueUrl(url: string): ParsedIssueUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  if (parsed.hostname.toLowerCase() !== 'github.com') return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length !== 4 || parts[2] !== 'issues') return null;
  if (!/^[1-9]\d*$/.test(parts[3])) return null;
  const issueNumber = Number(parts[3]);
  if (!Number.isSafeInteger(issueNumber)) return null;
  return { owner: decodeURIComponent(parts[0]), repo: decodeURIComponent(parts[1]), issueNumber, url };
}

export function buildIssueUrl(owner: string, repo: string, issueNumber: number): string {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) {
    throw new Error('issueNumber must be a positive safe integer');
  }
  return `https://github.com/${cleanUrlPart(owner, 'owner')}/${cleanUrlPart(repo, 'repo')}/issues/${issueNumber}`;
}
