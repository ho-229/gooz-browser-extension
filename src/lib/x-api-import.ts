import { t } from './i18n';
import { browser } from 'wxt/browser';
import { mergeAccounts, type FollowedAccount } from './accounts';
import { getXSource } from './source-tab';
import { ACCOUNTS_STORAGE_KEY, readAccounts } from './storage';
import { xApiPage, type XApiReply, type XApiUser, type XPinIssue } from './x-api-page';

export const X_API_JOB_PREFIX = 'gooz:x-api:v1:';
export interface XApiJob {
  version: 1;
  ownerId: string;
  cursor: string | null;
  seenIds: string[];
  visitedCursors: string[];
  pages: number;
  added: number;
  nextRequestAt: number;
  complete: boolean;
  pinRetryAt?: number;
  pinIssue?: XPinIssue;
}
export interface XApiProgress {
  ownerId: string;
  count: number;
  added: number;
  pages: number;
  phase: 'fetching' | 'waiting' | 'rate-limit';
  waitUntil: number;
  lastPageCount: number | null;
  pinIssue?: XPinIssue;
}
export interface XApiOutcome { reason: 'stopped' | 'end' | 'empty' | 'stalled' | 'rate-limit'; progress: XApiProgress }
/** Sync resumes unfinished work and starts a fresh scan after the last page. */
export type ImportMode = 'resume' | 'sync' | 'restart';

const messages = {
  source: 'import.xSource',
  auth: 'import.xAuth',
  'account-changed': 'import.xAccountChanged',
  network: 'import.xNetwork',
  response: 'import.xResponse',
  unavailable: 'import.xUnavailable',
} as const;

function account(user: XApiUser, now: string): FollowedAccount {
  return { key: `x:id:${user.id}`, platform: 'x', platformUserId: user.id, handle: user.handle,
    ...(user.name ? { displayName: user.name } : {}),
    ...(user.bio !== undefined ? { bio: user.bio } : {}),
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
    ...(user.pinnedPosts !== undefined ? { pinnedPosts: user.pinnedPosts } : {}),
    profileUrl: user.handle ? `https://x.com/${user.handle}` : `https://x.com/i/user/${user.id}`,
    firstSeenAt: now, lastSeenAt: now, sources: ['api'] };
}

function isJob(value: unknown, ownerId: string): value is XApiJob {
  if (!value || typeof value !== 'object') return false;
  const job = value as XApiJob;
  return job.version === 1 && job.ownerId === ownerId && typeof job.complete === 'boolean'
    && (job.complete ? job.cursor === null : typeof job.cursor === 'string' && /^(?:-1|[1-9]\d{0,99})$/.test(job.cursor))
    && Array.isArray(job.seenIds) && job.seenIds.every(id => typeof id === 'string' && /^[1-9]\d{0,24}$/.test(id))
    && Array.isArray(job.visitedCursors) && job.visitedCursors.every(cursor => typeof cursor === 'string')
    && Number.isSafeInteger(job.pages) && job.pages >= 0 && Number.isSafeInteger(job.added) && job.added >= 0
    && Number.isFinite(job.nextRequestAt) && job.nextRequestAt >= 0;
}

function waitUntil(time: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted || time <= Date.now()) { resolve(); return; }
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, Math.min(time - Date.now(), 60_000));
    signal.addEventListener('abort', done, { once: true });
  });
}

/** One page at a time; closing the manager stops the loop. Checkpoints survive reopening. */
export async function importXFollowing(tabId: number | undefined, signal: AbortSignal,
  onProgress: (progress: XApiProgress) => void, mode: ImportMode = 'resume'): Promise<XApiOutcome> {
  return navigator.locks.request('gooz:following-import', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error(t('import.locked'));
    const source = await getXSource(tabId);
    if (!source.url || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(new URL(source.url).hostname)) {
      throw new Error(t('import.xOnly'));
    }
    const request = async (command: 'session' | 'page', ownerId = '', cursor = '-1', readPinned = true) => {
      let results;
      try {
        results = await browser.scripting.executeScript({ target: { tabId: tabId! }, func: xApiPage, args: [command, ownerId, cursor, readPinned] });
      } catch { throw new Error(t('import.xAccess')); }
      const reply: XApiReply | undefined = results[0]?.result;
      if (!reply) throw new Error(t('import.xNoResponse'));
      if (reply.kind === 'error') throw new Error(t(messages[reply.code]));
      return reply;
    };
    const session = await request('session');
    if (session.kind !== 'session') throw new Error(t(messages.response));
    const key = X_API_JOB_PREFIX + session.ownerId;
    const raw = (await browser.storage.local.get(key))[key];
    if (raw !== undefined && !isJob(raw, session.ownerId)) throw new Error(t('import.xProgress'));
    let stored: XApiJob | undefined = raw;
    const restart = mode === 'restart' || (mode === 'sync' && stored?.complete);
    if (stored?.pinIssue?.code === 'metadata') stored = { ...stored, pinIssue: undefined };
    // The removed REST endpoint returned 404 immediately. Its backoff must not suppress
    // the new GraphQL reader. Preserve actual quota/auth/network backoffs.
    if (stored?.pinIssue?.status === 404 && !stored.pinIssue.reader && (restart || !stored.complete)) {
      stored = { ...stored, pinRetryAt: undefined, pinIssue: undefined };
    }
    let job: XApiJob = !restart && stored ? stored : { version: 1, ownerId: session.ownerId, cursor: '-1', seenIds: [], visitedCursors: [],
      pages: 0, added: 0, nextRequestAt: stored?.nextRequestAt ?? 0, complete: false, pinRetryAt: stored?.pinRetryAt, pinIssue: (stored?.pinRetryAt ?? 0) > Date.now() ? stored?.pinIssue : undefined };
    const seen = new Set(job.seenIds);
    let lastPageCount: number | null = null;
    let pinIssue: XPinIssue | undefined = job.pinIssue;
    let progress: XApiProgress;
    const report = (phase: XApiProgress['phase']) => {
      progress = { ownerId: job.ownerId, count: seen.size, added: job.added, pages: job.pages, phase, waitUntil: job.nextRequestAt, lastPageCount, pinIssue };
      onProgress(progress);
    };
    const finish = (reason: XApiOutcome['reason']): XApiOutcome => ({ reason, progress });
    report('waiting');
    if (job.complete) return finish('end');
    await browser.storage.local.set({ [key]: job });
    let rateLimits = 0;
    while (!signal.aborted) {
      while (!signal.aborted && Date.now() < job.nextRequestAt) await waitUntil(job.nextRequestAt, signal);
      if (signal.aborted) break;
      const cursor = job.cursor!;
      report('fetching');
      if (signal.aborted) break;
      const reply = await request('page', job.ownerId, cursor, (job.pinRetryAt ?? 0) <= Date.now());
      if (reply.kind === 'session' || reply.ownerId !== job.ownerId) throw new Error(t(messages['account-changed']));
      if (reply.kind === 'rate-limit') {
        job = { ...job, nextRequestAt: Math.max(Date.now() + 1000, reply.waitUntil) };
        await browser.storage.local.set({ [key]: job });
        report('rate-limit');
        if (++rateLimits >= 3) return finish('rate-limit');
        continue;
      }
      rateLimits = 0;
      // Preserve the actual failure across subsequent skipped pages and reopening.
      // Metadata gaps must not overwrite a concrete HTTP/timeout error.
      if (reply.pinIssue && (!pinIssue || !['metadata', 'cooldown', 'missing'].includes(reply.pinIssue.code))) pinIssue = reply.pinIssue;
      const newIds = reply.users.filter(user => !seen.has(user.id));
      const stalled = reply.nextCursor !== null && (reply.nextCursor === cursor || job.visitedCursors.includes(reply.nextCursor)
        || !reply.users.length || !newIds.length);
      const empty = seen.size === 0 && !reply.users.length;
      // Account rows and cursor are committed together. On a failed write this page is replayed.
      const latest = await readAccounts();
      const merged = mergeAccounts(latest.accounts, reply.users.map(user => account(user, new Date().toISOString())));
      const nextSeen = new Set([...seen, ...reply.users.map(user => user.id)]);
      const next: XApiJob = { ...job, seenIds: [...nextSeen], pages: job.pages + 1,
        added: job.added + Math.max(0, merged.length - latest.accounts.length),
        cursor: stalled || empty ? cursor : reply.nextCursor,
        visitedCursors: stalled || empty ? job.visitedCursors : [...job.visitedCursors, cursor],
        complete: !empty && reply.nextCursor === null,
        pinIssue, nextRequestAt: reply.waitUntil, pinRetryAt: reply.pinRetryAt ?? job.pinRetryAt };
      await browser.storage.local.set({ [ACCOUNTS_STORAGE_KEY]: { ...latest, coverage: 'partial', accounts: merged }, [key]: next });
      job = next;
      lastPageCount = reply.users.length;
      for (const id of nextSeen) seen.add(id);
      report('waiting');
      if (signal.aborted) break;
      if (empty) return finish('empty');
      if (stalled) return finish('stalled');
      if (job.complete) return finish('end');
    }
    return finish('stopped');
  });
}
