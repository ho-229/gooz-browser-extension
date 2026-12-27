import { t } from './i18n';
import { browser } from 'wxt/browser';

const RELOAD = 'transfer.reloadExtension';

// Start from the dashboard click. The dialog can still offer a single host if discovery is denied.
export function requestDiscoveryAccess(): Promise<string | null> {
  return allowPhoneNetwork().then(() => null, error => error instanceof Error ? error.message : t('transfer.denied'));
}

/** Keep the permission request in the initiating click gesture, without a preceding await. */
export async function allowPhoneNetwork(address?: string): Promise<void> {
  if (!browser.runtime.getManifest().optional_host_permissions?.includes('http://*/*')) throw new Error(t(RELOAD));
  try {
    const origins = [address ? `http://${new URL(address).hostname}/*` : 'http://*/*'];
    if (!await browser.permissions.request({ origins })) throw new Error(t('transfer.denied'));
  } catch (error) {
    if (error instanceof Error && /Only permissions specified|manifest/i.test(error.message)) throw new Error(t(RELOAD));
    throw error;
  }
}
