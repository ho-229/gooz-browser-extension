import { browser } from 'wxt/browser';
import { apiAccount, mergeAccounts, parseProfileLines, type FollowedAccount, type Platform } from './accounts';
import { t } from './i18n';
import { pinNotice } from './pin-notice';
import { pixivApiPage } from './pixiv-api-page';
import { getImportSource } from './source-tab';
import { readAccounts, writeAccounts } from './storage';
import { requestX, type XLookup } from './x-api-page';

export function pendingProfiles(accounts: FollowedAccount[], platform: Platform) {
  return accounts.filter(a => a.platform === platform && a.sources.includes('manual') && !a.sources.includes('api')
    && !a.displayName && a.bio == null && !a.avatarUrl);
}

function* queries(accounts: FollowedAccount[], platform: Platform) {
  if (platform === 'pixiv') {
    for (const account of accounts) yield { profileId: account.platformUserId! };
    return;
  }
  const names: string[] = [], ids: string[] = [];
  for (const account of accounts) {
    if (account.platformUserId) ids.push(account.platformUserId);
    else if (account.handle) names.push(account.handle);
  }
  for (const [by, keys] of [['screen_name', names], ['user_id', ids]] as const) {
    for (let i = 0; i < keys.length; i += 100) yield { by, values: keys.slice(i, i + 100) };
  }
}

async function lookup(tabId: number, query: XLookup | { profileId: string }, readPins: boolean) {
  if ('by' in query) return requestX(tabId, { kind: 'profiles', ...query, readPinned: readPins });
  const [frame] = await browser.scripting.executeScript({ target: { tabId }, func: pixivApiPage, args: [query] });
  return frame?.result;
}

function profileError(platform: Platform, reply: Extract<Awaited<ReturnType<typeof lookup>>, { kind: 'error' }>) {
  const x = platform === 'x';
  const messages = {
    source: 'import.accessExpired', auth: x ? 'import.xAuth' : 'import.pixivAuth',
    'account-changed': x ? 'import.xAccountChanged' : 'import.pixivAccountChanged',
    network: x ? 'import.xNetwork' : 'import.pixivNetwork',
    response: 'profiles.invalidResponse', unavailable: 'profiles.failed',
  } as const;
  const message = t(messages[reply.code], x ? 'X' : 'Pixiv');
  if ('status' in reply && reply.status) return `${message} HTTP ${reply.status}`;
  if ('apiCode' in reply && reply.apiCode) return `${message} X ${reply.apiCode}`;
  return message;
}

export interface ProfileRequest {
  /** Omit to retry previously saved links for this site. */
  draft?: string;
  platform: Platform | null;
  signal: AbortSignal;
  report: (done: number, total: number) => void;
}

export async function importProfileLinks(tabId: number | undefined, { draft, platform, signal, report }: ProfileRequest) {
  return navigator.locks.request('gooz:following-import', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error(t('import.locked'));
    let store = await readAccounts();
    const parsed = draft === undefined ? null : parseProfileLines(draft);
    const links = parsed ? mergeAccounts([], parsed.accounts) : platform ? pendingProfiles(store.accounts, platform) : [];
    if (!links.length) throw new Error(t('accounts.invalidLinks'));

    // Persist pasted links before requesting site access, even for a mixed-platform draft.
    if (parsed) {
      store.accounts = mergeAccounts(store.accounts, links);
      await writeAccounts(store);
    }
    const rejected = parsed?.rejected ?? [];
    const notices: string[] = [];
    if (rejected.length) notices.push(t('accounts.unrecognizedLines', rejected.length));
    const result = () => ({ store, rejected: rejected.join('\n'), notice: notices.join(' ') });
    const targets = links.filter(account => account.platform === platform);
    if (!tabId || !platform || !targets.length) return result();

    const expired = t('import.accessExpired', platform === 'x' ? 'X' : 'Pixiv');
    report(0, targets.length);
    if (!await getImportSource(tabId, platform).catch(() => null)) {
      notices.push(expired);
      return result();
    }

    const batch: FollowedAccount[] = [];
    const updated = new Set<string>();
    async function flush() {
      if (!batch.length) return;
      store = await readAccounts();
      store.accounts = mergeAccounts(store.accounts, batch);
      await writeAccounts(store);
      batch.length = 0;
    }

    let done = 0, missing = 0, pinRetryAt = 0, pinWarning = '';
    for (const query of queries(targets, platform)) {
      if (signal.aborted) break;
      const reply = await lookup(tabId, query, Date.now() >= pinRetryAt).catch(() => null);
      if (!reply || reply.kind === 'session' || reply.kind === 'page') { notices.push(expired); break; }
      if (reply.kind === 'rate-limit') { notices.push(t('import.limited')); break; }
      if (reply.kind === 'error') {
        if (reply.code === 'unavailable' && platform === 'pixiv') {
          missing++;
          report(++done, targets.length);
          continue;
        }
        notices.push(profileError(platform, reply));
        break;
      }

      const requested = query.values?.length ?? 1;
      const users = reply.kind === 'profile' ? [reply.user] : reply.users;
      const now = new Date().toISOString();
      for (const user of users) {
        const account = apiAccount(platform, user, now);
        batch.push(account);
        updated.add(account.key);
      }
      if (batch.length >= 20) await flush();
      done += requested;
      missing += requested - users.length;
      report(done, targets.length);
      if (reply.kind === 'profiles') {
        pinWarning ||= pinNotice(reply.pinIssue);
        pinRetryAt = reply.pinRetryAt ?? pinRetryAt;
        if (reply.waitUntil > Date.now() && done < targets.length) { notices.push(t('import.limited')); break; }
      }
    }
    await flush();
    if (missing) notices.push(t('profiles.missing', missing));
    if (pinWarning) notices.push(pinWarning);
    if (updated.size) notices.unshift(t('profiles.read', updated.size));
    return result();
  });
}
