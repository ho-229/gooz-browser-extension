import type { AccountStore } from './accounts';

/** One account envelope for file backups and phone transfers. */
export function accountPayload(store: AccountStore): AccountStore {
  // Stored records may carry local annotations from older builds. Export only profile fields.
  const accounts = store.accounts.map(({ key, platform, platformUserId, handle, displayName, bio, avatarUrl,
    pinnedPosts, profileUrl, firstSeenAt, lastSeenAt, sources }) => ({
    key, platform, platformUserId, handle, displayName, bio, avatarUrl, pinnedPosts, profileUrl, firstSeenAt, lastSeenAt, sources,
  }));
  return { schemaVersion: store.schemaVersion, coverage: store.coverage, accounts };
}

export function accountExport(store: AccountStore, now = new Date().toISOString()): string {
  return JSON.stringify({ ...accountPayload(store), exportedAt: now }, null, 2);
}
