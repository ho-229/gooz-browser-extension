import type { AccountStore } from './accounts';

/** One account envelope for file backups and phone transfers. */
export function accountPayload(store: AccountStore): AccountStore {
  return { schemaVersion: 1, coverage: 'partial', accounts: store.accounts.map(({ eventEdits: _edits, ...account }) => account) };
}

export function accountExport(store: AccountStore, now = new Date().toISOString()): string {
  return JSON.stringify({ ...accountPayload(store), exportedAt: now }, null, 2);
}
