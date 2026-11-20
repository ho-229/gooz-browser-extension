import { browser } from 'wxt/browser';

/** OS-owned feedback, never an app-drawn toast. Notification failure must not fail an operation. */
export async function notify(message: string): Promise<void> {
  if (!message) return;
  try {
    await browser.notifications.create('gooz-feedback', {
      type: 'basic', iconUrl: browser.runtime.getURL('/icon128.png'),
      title: 'gooz', message, silent: true,
    });
  } catch { /* The user may have disabled browser/OS notifications. */ }
}
