import { t } from './i18n';
import { browser } from 'wxt/browser';
import { mergeAccounts, type FollowedAccount } from './accounts';
import { getPixivSource } from './source-tab';
import { ACCOUNTS_STORAGE_KEY, readAccounts } from './storage';
import { pixivApiPage, type PixivApiReply, type PixivScope } from './pixiv-api-page';
import type { ImportMode, XApiProgress, XApiOutcome } from './x-api-import';

export const PIXIV_API_JOB_PREFIX = 'gooz:pixiv-api:v1:';
export interface PixivApiJob {
  version: 1;
  ownerId: string;
  scope: PixivScope;
  offset: number;
  seenIds: string[];
  scopeIds: string[];
  pages: number;
  added: number;
  nextRequestAt: number;
  complete: boolean;
  incomplete: boolean;
}
export interface PixivApiProgress extends XApiProgress { scope: PixivScope; incomplete: boolean }
export interface PixivApiOutcome { reason: XApiOutcome['reason']; progress: PixivApiProgress }
const messages = {
  source: 'import.pixivSource',
  auth: 'import.pixivAuth',
  'account-changed': 'import.pixivAccountChanged',
  network: 'import.pixivNetwork',
  response: 'import.pixivResponse',
  unavailable: 'import.pixivUnavailable',
} as const;
function isJob(value: unknown, ownerId: string): value is PixivApiJob {
  if (!value || typeof value !== 'object') return false;
  const job = value as PixivApiJob;
  return job.version === 1 && job.ownerId === ownerId && ['show', 'hide'].includes(job.scope)
    && Number.isSafeInteger(job.offset) && job.offset >= 0 && job.offset % 100 === 0
    && Number.isSafeInteger(job.pages) && job.pages >= 0 && Number.isSafeInteger(job.added) && job.added >= 0
    && Number.isFinite(job.nextRequestAt) && job.nextRequestAt >= 0 && typeof job.complete === 'boolean' && typeof job.incomplete === 'boolean'
    && [job.seenIds, job.scopeIds].every(ids => Array.isArray(ids) && ids.every(id => typeof id === 'string' && /^[1-9]\d{0,24}$/.test(id)));
}
function waitUntil(time: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted || time <= Date.now()) { resolve(); return; }
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, Math.min(time - Date.now(), 60_000));
    signal.addEventListener('abort', done, { once: true });
  });
}
export async function importPixivFollowing(tabId: number | undefined, signal: AbortSignal,
  onProgress: (progress: PixivApiProgress) => void, mode: ImportMode = 'resume'): Promise<PixivApiOutcome> {
  return navigator.locks.request('gooz:following-import', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error(t('import.locked'));
    await getPixivSource(tabId);
    const request = async (command: 'session' | 'page', owner = '', scope: PixivScope = 'show', offset = 0) => {
      let result;
      try { result = await browser.scripting.executeScript({ target: { tabId: tabId! }, func: pixivApiPage, args: [command, owner, scope, offset] }); }
      catch { throw new Error(t('import.pixivAccess')); }
      const reply: PixivApiReply | undefined = result[0]?.result;
      if (!reply) throw new Error(t('import.pixivNoResponse'));
      if (reply.kind === 'error') throw new Error(t(messages[reply.code]));
      return reply;
    };
    const session = await request('session');
    if (session.kind === 'rate-limit') throw new Error(t('import.pixivRateLimit', new Date(session.waitUntil).toLocaleTimeString()));
    if (session.kind !== 'session') throw new Error(t(messages.response));
    const key = PIXIV_API_JOB_PREFIX + session.ownerId;
    const stored = (await browser.storage.local.get(key))[key];
    if (stored !== undefined && !isJob(stored, session.ownerId)) throw new Error(t('import.pixivProgress'));
    const restart = mode === 'restart' || (mode === 'sync' && stored?.complete);
    let job: PixivApiJob = !restart && stored ? stored : { version: 1, ownerId: session.ownerId, scope: 'show', offset: 0,
      seenIds: [], scopeIds: [], pages: 0, added: 0, nextRequestAt: stored?.nextRequestAt ?? 0, complete: false, incomplete: false };
    let lastPageCount: number | null = null;
    let progress: PixivApiProgress;
    const report = (phase: XApiProgress['phase']) => {
      progress = { ownerId: job.ownerId, count: job.seenIds.length, added: job.added, pages: job.pages, phase,
        waitUntil: job.nextRequestAt, lastPageCount, scope: job.scope, incomplete: job.incomplete };
      onProgress(progress);
    };
    const finish = (reason: PixivApiOutcome['reason']): PixivApiOutcome => ({ reason, progress });
    report('waiting');
    if (job.complete) return finish('end');
    await browser.storage.local.set({ [key]: job });
    let rateLimits = 0;
    while (!signal.aborted) {
      while (!signal.aborted && Date.now() < job.nextRequestAt) await waitUntil(job.nextRequestAt, signal);
      if (signal.aborted) break;
      report('fetching');
      if (signal.aborted) break;
      const reply = await request('page', job.ownerId, job.scope, job.offset);
      if (reply.kind === 'session' || reply.ownerId !== job.ownerId) throw new Error(t(messages['account-changed']));
      if (reply.kind === 'rate-limit') {
        job = { ...job, nextRequestAt: Math.max(Date.now() + 1000, reply.waitUntil) };
        await browser.storage.local.set({ [key]: job }); report('rate-limit');
        if (++rateLimits >= 3) return finish('rate-limit');
        continue;
      }
      if (reply.scope !== job.scope || reply.offset !== job.offset) throw new Error(t(messages.response));
      rateLimits = 0;
      const currentIds = new Set(job.scopeIds);
      const repeated = reply.users.length > 0 && reply.users.every(user => currentIds.has(user.id));
      for (const user of reply.users) currentIds.add(user.id);
      // Offset counts server-side slots, including deleted/unavailable accounts, not returned rows.
      const scopeEnd = reply.users.length === 0 || job.offset + 100 >= reply.total;
      const nextScope = scopeEnd && job.scope === 'show' ? 'hide' : job.scope;
      const latest = await readAccounts();
      const now = new Date().toISOString();
      const incoming: FollowedAccount[] = reply.users.map(user => ({ key: `pixiv:id:${user.id}`, platform: 'pixiv', platformUserId: user.id,
        handle: null, displayName: user.name, ...(user.bio !== undefined ? { bio: user.bio } : {}),
        ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
        profileUrl: `https://www.pixiv.net/users/${user.id}`, firstSeenAt: now, lastSeenAt: now, sources: ['api'] }));
      const merged = mergeAccounts(latest.accounts, incoming);
      const next: PixivApiJob = { ...job, scope: repeated ? job.scope : nextScope,
        offset: repeated ? job.offset : scopeEnd ? 0 : job.offset + 100,
        seenIds: [...new Set([...job.seenIds, ...reply.users.map(user => user.id)])],
        scopeIds: !repeated && nextScope !== job.scope ? [] : [...currentIds], pages: job.pages + 1,
        added: job.added + Math.max(0, merged.length - latest.accounts.length), nextRequestAt: 0,
        complete: !repeated && scopeEnd && job.scope === 'hide',
        incomplete: job.incomplete || (scopeEnd && currentIds.size < reply.total) };
      await browser.storage.local.set({ [ACCOUNTS_STORAGE_KEY]: { ...latest, coverage: 'partial', accounts: merged }, [key]: next });
      job = next; lastPageCount = reply.users.length; report('waiting');
      if (signal.aborted) break;
      if (repeated) return finish('stalled');
      if (job.complete) return finish('end');
    }
    return finish('stopped');
  });
}
