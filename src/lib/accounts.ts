import { mergeEventEdits, type EventEdits } from './event-edits';
export type Platform = 'x' | 'pixiv';
export type ImportSource = 'manual' | 'page' | 'api';
export interface ProfilePost { id: string; text: string; createdAt?: string }

export interface FollowedAccount {
  key: string;
  platform: Platform;
  platformUserId: string | null;
  handle: string | null;
  displayName?: string | null;
  /** Missing/null means not fetched; an empty string is a confirmed empty biography. */
  bio?: string | null;
  /** HTTPS profile-image URL supplied by the platform; optional in older exports. */
  avatarUrl?: string | null;
  /** Missing = unavailable; [] = platform confirmed no pinned post. */
  pinnedPosts?: ProfilePost[] | null;
  eventEdits?: EventEdits;
  profileUrl: string;
  firstSeenAt: string;
  lastSeenAt: string;
  sources: ImportSource[];
}

export interface AccountStore {
  schemaVersion: 1;
  coverage: 'partial';
  accounts: FollowedAccount[];
}

export const EMPTY_STORE: AccountStore = { schemaVersion: 1, coverage: 'partial', accounts: [] };
const X_RESERVED = new Set(['home', 'explore', 'search', 'notifications', 'messages', 'settings', 'i', 'intent', 'compose', 'login', 'logout', 'signup', 'tos', 'privacy', 'about', 'help']);

/** X handles are provisional identities, never pretend they are stable user IDs. */
export function parseProfile(input: string, source: ImportSource, now = new Date().toISOString()): FollowedAccount | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(host)) {
    const stableId = /^\/i\/user\/([1-9]\d{0,24})\/?$/.exec(url.pathname)?.[1];
    if (stableId) return { key: `x:id:${stableId}`, platform: 'x', platformUserId: stableId, handle: null,
      profileUrl: `https://x.com/i/user/${stableId}`, firstSeenAt: now, lastSeenAt: now, sources: [source] };
    const match = /^\/([a-zA-Z0-9_]{1,15})\/?$/.exec(url.pathname);
    const handle = match?.[1]?.toLowerCase();
    if (!handle || X_RESERVED.has(handle)) return null;
    return { key: `x:handle:${handle}`, platform: 'x', platformUserId: null, handle, profileUrl: `https://x.com/${handle}`, firstSeenAt: now, lastSeenAt: now, sources: [source] };
  }
  if (['pixiv.net', 'www.pixiv.net'].includes(host)) {
    const match = /^\/(?:[a-z]{2}\/)?users\/([1-9]\d{0,24})\/?$/.exec(url.pathname);
    const id = match?.[1];
    if (!id) return null;
    return { key: `pixiv:id:${id}`, platform: 'pixiv', platformUserId: id, handle: null, profileUrl: `https://www.pixiv.net/users/${id}`, firstSeenAt: now, lastSeenAt: now, sources: [source] };
  }
  return null;
}

export function parseProfileLines(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const accounts: FollowedAccount[] = [];
  const rejected: string[] = [];
  for (const line of lines) {
    const account = parseProfile(line, 'manual');
    if (account) accounts.push(account);
    else rejected.push(line);
  }
  return { accounts, rejected };
}

export function mergeAccounts(existing: FollowedAccount[], incoming: FollowedAccount[]): FollowedAccount[] {
  const records = new Map(existing.map(account => [account.key, account]));
  const handles = new Map<string, Set<string>>();
  const index = (account: FollowedAccount, remove = false) => {
    if (account.platform !== 'x' || !account.handle) return;
    const keys = handles.get(account.handle) ?? new Set<string>();
    if (remove) keys.delete(account.key); else keys.add(account.key);
    handles.set(account.handle, keys);
  };
  for (const account of existing) index(account);
  const combine = (previous: FollowedAccount, account: FollowedAccount): FollowedAccount => {
    const newer = Date.parse(account.lastSeenAt) >= Date.parse(previous.lastSeenAt);
    const preferred = newer ? account : previous;
    const fallback = newer ? previous : account;
    const id = account.platformUserId ?? previous.platformUserId;
    const handle = preferred.handle ?? fallback.handle;
    const name = preferred.displayName || fallback.displayName;
    const bio = preferred.bio ?? fallback.bio;
    const avatarUrl = preferred.avatarUrl || fallback.avatarUrl;
    const pinnedPosts = preferred.pinnedPosts ?? fallback.pinnedPosts;
    return {
      ...preferred, ...((previous.eventEdits || account.eventEdits) ? { eventEdits: mergeEventEdits(previous.eventEdits, account.eventEdits) } : {}), key: account.key, platformUserId: id, handle,
      profileUrl: account.platform === 'pixiv' ? `https://www.pixiv.net/users/${id}`
        : handle ? `https://x.com/${handle}` : `https://x.com/i/user/${id}`,
      ...(name ? { displayName: name } : {}),
      ...(typeof bio === 'string' ? { bio } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(pinnedPosts != null ? { pinnedPosts } : {}),
      firstSeenAt: Date.parse(previous.firstSeenAt) < Date.parse(account.firstSeenAt) ? previous.firstSeenAt : account.firstSeenAt,
      lastSeenAt: newer ? account.lastSeenAt : previous.lastSeenAt,
      sources: [...new Set([...previous.sources, ...account.sources])],
    };
  };
  for (const account of incoming) {
    let next = account;
    if (account.platform === 'x' && account.platformUserId && account.handle) {
      const placeholder = records.get(`x:handle:${account.handle}`);
      if (placeholder && !placeholder.platformUserId) {
        next = combine(placeholder, next);
        records.delete(placeholder.key); index(placeholder, true);
      }
    } else if (account.platform === 'x' && account.handle && !account.platformUserId) {
      const candidates = [...(handles.get(account.handle) ?? [])].map(key => records.get(key)!).filter(item => item.platformUserId);
      if (candidates.length === 1) next = { ...account, ...candidates[0]!,
        firstSeenAt: account.firstSeenAt, lastSeenAt: account.lastSeenAt, sources: account.sources,
        ...((account.eventEdits || candidates[0]!.eventEdits) ? { eventEdits: mergeEventEdits(candidates[0]!.eventEdits, account.eventEdits) } : {}) };
    }
    const previous = records.get(next.key);
    if (previous) {
      next = combine(previous, next);
      index(previous, true);
    }
    records.set(next.key, next); index(next);
  }
  return [...records.values()];
}

export function isXPage(input: string): boolean {
  let url: URL;
  try { url = new URL(input); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname);
}

export function importPlatform(input: string): Platform | null {
  if (isXPage(input)) return 'x';
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password
      && ['pixiv.net', 'www.pixiv.net'].includes(url.hostname)) return 'pixiv';
  } catch { /* Invalid URL. */ }
  return null;
}
