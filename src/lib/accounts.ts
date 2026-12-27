import type { PixivApiUser } from './pixiv-api-page';
import type { XApiUser } from './x-api-page';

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

export function apiAccount(platform: Platform, user: XApiUser | PixivApiUser, now: string): FollowedAccount {
  const handle = 'handle' in user ? user.handle : null;
  const profileUrl = platform === 'pixiv' ? `https://www.pixiv.net/users/${user.id}`
    : handle ? `https://x.com/${handle}` : `https://x.com/i/user/${user.id}`;
  return { key: `${platform}:id:${user.id}`, platform, platformUserId: user.id, handle, profileUrl,
    ...(user.name !== undefined ? { displayName: user.name } : {}),
    ...(user.bio !== undefined ? { bio: user.bio } : {}),
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
    ...('pinnedPosts' in user && user.pinnedPosts !== undefined ? { pinnedPosts: user.pinnedPosts } : {}),
    firstSeenAt: now, lastSeenAt: now, sources: ['api'] };
}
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

function provenance(first: FollowedAccount, second: FollowedAccount) {
  return {
    firstSeenAt: Date.parse(first.firstSeenAt) < Date.parse(second.firstSeenAt) ? first.firstSeenAt : second.firstSeenAt,
    lastSeenAt: Date.parse(first.lastSeenAt) > Date.parse(second.lastSeenAt) ? first.lastSeenAt : second.lastSeenAt,
    sources: [...new Set([...first.sources, ...second.sources])],
  };
}

function combine(previous: FollowedAccount, incoming: FollowedAccount): FollowedAccount {
  const newer = Date.parse(incoming.lastSeenAt) >= Date.parse(previous.lastSeenAt);
  const preferred = newer ? incoming : previous;
  const fallback = newer ? previous : incoming;
  const handle = preferred.handle ?? fallback.handle;
  const name = preferred.displayName || fallback.displayName;
  const bio = preferred.bio ?? fallback.bio;
  const avatarUrl = preferred.avatarUrl || fallback.avatarUrl;
  const pinnedPosts = preferred.pinnedPosts ?? fallback.pinnedPosts;
  return {
    ...preferred, ...provenance(previous, incoming), handle,
    profileUrl: handle ? `https://x.com/${handle}` : preferred.profileUrl,
    ...(name ? { displayName: name } : {}),
    ...(typeof bio === 'string' ? { bio } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(pinnedPosts != null ? { pinnedPosts } : {}),
  };
}

export function mergeAccounts(existing: FollowedAccount[], incoming: FollowedAccount[]): FollowedAccount[] {
  const records = new Map(existing.map(account => [account.key, account]));
  const touched = new Set<string>();
  for (const account of incoming) {
    const previous = records.get(account.key);
    records.set(account.key, previous ? combine(previous, account) : account);
    touched.add(account.key);
  }

  // A handle can be reused. Resolve placeholders only after all IDs and renames are known.
  const owners = new Map<string, FollowedAccount | null>();
  for (const account of records.values()) {
    if (account.platform !== 'x' || !account.platformUserId || !account.handle) continue;
    owners.set(account.handle, owners.has(account.handle) ? null : account);
  }
  for (const link of records.values()) {
    if (link.platform !== 'x' || link.platformUserId || !link.handle) continue;
    const owner = owners.get(link.handle);
    if (!owner || (!touched.has(link.key) && !touched.has(owner.key))) continue;
    records.delete(link.key);
    const history = touched.has(link.key) ? provenance(owner, link) : provenance(link, owner);
    records.set(owner.key, { ...owner, ...history });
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
