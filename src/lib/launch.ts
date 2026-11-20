import { browser } from 'wxt/browser';
import { importPlatform } from './accounts';

const MANAGER_TAB_KEY = 'gooz:manager-tab';

export function readSourceTabId(search: string): number | undefined {
  const value = new URLSearchParams(search).get('sourceTabId');
  if (!value || !/^\d+$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export async function openDashboard(source: { id?: number; url?: string }) {
  const baseUrl = browser.runtime.getURL('/dashboard.html');
  const url = new URL(baseUrl);
  if (source.id && source.url && importPlatform(source.url)) {
    url.searchParams.set('sourceTabId', String(source.id));
  }
  const saved = await browser.storage.session.get(MANAGER_TAB_KEY);
  const existingId = saved[MANAGER_TAB_KEY];
  if (typeof existingId === 'number') {
    try {
      const existing = await browser.tabs.get(existingId);
      // Never reuse a remembered tab that the user has navigated elsewhere.
      if (existing.url?.split('?')[0] === baseUrl) {
        const shouldNavigate = url.searchParams.has('sourceTabId') && existing.url !== url.href;
        await browser.tabs.update(existingId, { active: true, ...(shouldNavigate ? { url: url.href } : {}) });
        await browser.windows.update(existing.windowId, { focused: true });
        return;
      }
    } catch { /* Closed tab: create a new manager below. */ }
  }
  const created = await browser.tabs.create({ url: url.href });
  if (created.id !== undefined) await browser.storage.session.set({ [MANAGER_TAB_KEY]: created.id });
}
