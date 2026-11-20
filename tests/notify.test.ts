import { beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('wxt/browser', () => ({ browser: { notifications: api,
  runtime: { getURL: (path: string) => `chrome-extension://test${path}` } } }));
import { notify } from '../src/lib/notify';
import { pinNotice } from '../src/lib/pin-notice';
beforeEach(() => { api.create.mockReset().mockResolvedValue('gooz-feedback'); });
describe('system feedback', () => {
  it('sends feedback through the OS with one replaceable notification', async () => {
    await notify('Saved'); await notify('Imported');
    expect(api.create).toHaveBeenLastCalledWith('gooz-feedback', {
      type: 'basic', iconUrl: 'chrome-extension://test/icon128.png', title: 'gooz', message: 'Imported', silent: true,
    });
  });
  it('does not reject a successful operation when system notifications are disabled', async () => {
    api.create.mockRejectedValue(Error('disabled'));
    await expect(notify('Saved')).resolves.toBeUndefined();
  });
  it('does not report unknown pin metadata as a failure, but retains concrete errors', () => {
    expect(pinNotice({ code: 'metadata' })).toBe('');
    expect(pinNotice({ code: 'denied', status: 403 })).toContain('403');
    expect(pinNotice({ code: 'missing' })).not.toBe('');
  });
});
