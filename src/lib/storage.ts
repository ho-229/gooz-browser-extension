import { t } from './i18n';
import { browser } from 'wxt/browser';
import { EMPTY_STORE, type AccountStore } from './accounts';

export const ACCOUNTS_STORAGE_KEY = 'gooz:accounts:v1';
const STORAGE_KEY = ACCOUNTS_STORAGE_KEY;

export async function readAccounts(): Promise<AccountStore> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY];
  if (stored === undefined) return { ...EMPTY_STORE, accounts: [] };
  if (stored === null || typeof stored !== 'object'
    || !('schemaVersion' in stored) || stored.schemaVersion !== 1
    || !('accounts' in stored) || !Array.isArray(stored.accounts)) {
    throw new Error(t('accounts.invalidStorage'));
  }
  return stored as AccountStore;
}

export async function writeAccounts(store: AccountStore): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: store });
}
