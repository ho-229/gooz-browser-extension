import { t } from './i18n';
import { browser } from 'wxt/browser';
import { importPlatform, type Platform } from './accounts';

/** Uses the source selected by the toolbar action, with no permanent site access. */
export async function getImportSource(sourceTabId: number | undefined, platform?: Platform) {
  const label = platform === 'x' ? 'X' : platform === 'pixiv' ? 'Pixiv' : t('import.platform');
  if (!sourceTabId || !Number.isSafeInteger(sourceTabId) || sourceTabId < 1) {
    throw new Error(t('import.connectPage', label));
  }
  let tab;
  try { tab = await browser.tabs.get(sourceTabId); }
  catch { throw new Error(t('import.pageClosed', label)); }
  const actual = tab.url ? importPlatform(tab.url) : null;
  if (!actual || (platform && actual !== platform)) {
    throw new Error(t('import.accessExpired', label));
  }
  return tab;
}

export const getXSource = (id: number | undefined) => getImportSource(id, 'x');
export const getPixivSource = (id: number | undefined) => getImportSource(id, 'pixiv');
