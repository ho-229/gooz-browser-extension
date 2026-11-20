import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { openDashboard } from '../lib/launch';

export default defineBackground(() => {
  let pending = Promise.resolve();
  browser.action.onClicked.addListener(tab => {
    pending = pending.then(() => openDashboard(tab)).catch(error => {
      console.error('Unable to open gooz', error);
    });
  });
});
