import { beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({
  runtime: { getURL: vi.fn(() => 'chrome-extension://gooz/dashboard.html') },
  storage: { session: { get: vi.fn(), set: vi.fn() } },
  tabs: { get: vi.fn(), create: vi.fn(), update: vi.fn() }, windows: { update: vi.fn() },
}));
vi.mock('wxt/browser', () => ({ browser: api }));
import { openDashboard, readSourceTabId } from '../src/lib/launch';

describe('dashboard launch', () => {
  beforeEach(() => { vi.clearAllMocks(); api.storage.session.get.mockResolvedValue({}); api.tabs.create.mockResolvedValue({ id: 9 }); });
  it.each(['https://x.com/home', 'https://x.com/test', 'https://x.com/test/following', 'https://x.com/test/status/123', 'https://www.pixiv.net/', 'https://www.pixiv.net/users/42/following'])('carries the authorized source into the new manager: %s', async url => {
    await openDashboard({ id: 42, url });
    expect(api.tabs.create).toHaveBeenCalledWith({ url: 'chrome-extension://gooz/dashboard.html?sourceTabId=42' });
  });
  it.each(['https://example.com', 'https://www.pixiv.net.evil.test/'])('opens only the manager from a page without API import support: %s', async url => {
    await openDashboard({ id: 42, url });
    expect(api.tabs.create).toHaveBeenCalledWith({ url: 'chrome-extension://gooz/dashboard.html' });
  });
  it('reuses the manager without reloading its in-progress form for the same source', async () => {
    api.storage.session.get.mockResolvedValue({ 'gooz:manager-tab': 9 });
    api.tabs.get.mockResolvedValue({ id: 9, windowId: 1, url: 'chrome-extension://gooz/dashboard.html?sourceTabId=42' });
    await openDashboard({ id: 42, url: 'https://x.com/test/following' });
    expect(api.tabs.update).toHaveBeenCalledWith(9, { active: true });
    expect(api.tabs.create).not.toHaveBeenCalled();
  });
  it('does not overwrite a remembered manager tab that the user navigated elsewhere', async () => {
    api.storage.session.get.mockResolvedValue({ 'gooz:manager-tab': 9 });
    api.tabs.get.mockResolvedValue({ id: 9, windowId: 1, url: 'https://example.com' });
    await openDashboard({});
    expect(api.tabs.update).not.toHaveBeenCalled();
    expect(api.tabs.create).toHaveBeenCalled();
  });
  it.each(['', '?sourceTabId=-1', '?sourceTabId=0', '?sourceTabId=abc', '?sourceTabId=1.5'])('rejects an invalid source ID %s', query => expect(readSourceTabId(query)).toBeUndefined());
});
