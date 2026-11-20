import { beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ tabs: { get: vi.fn(), update: vi.fn() }, windows: { update: vi.fn() } }));
vi.mock('wxt/browser', () => ({ browser: api }));
import { getXSource, getPixivSource, getImportSource } from '../src/lib/source-tab';

describe('X import source', () => {
  beforeEach(() => vi.resetAllMocks());
  it.each(['https://x.com/home', 'https://x.com/test', 'https://x.com/test/following', 'https://x.com/test/status/123', 'https://twitter.com/home'])('uses the authorized X source at %s', async url => {
    const tab = { id: 42, windowId: 1, url };
    api.tabs.get.mockResolvedValue(tab);
    expect(await getXSource(42)).toEqual(tab);
    expect(api.tabs.get).toHaveBeenCalledWith(42);
  });
  it.each(['https://x.com.evil.test/home', 'http://x.com/home', 'https://www.pixiv.net/users/42/following', undefined])('rejects an unauthorized or non-X source: %s', async url => {
    api.tabs.get.mockResolvedValue({ id: 42, url });
    await expect(getXSource(42)).rejects.toThrow('离开 X');
  });
  it('reports a closed source', async () => {
    api.tabs.get.mockRejectedValue(new Error('No tab'));
    await expect(getXSource(42)).rejects.toThrow('已关闭');
  });
  it('requires an explicit source from the toolbar action', async () => {
    await expect(getXSource(undefined)).rejects.toThrow('工具栏');
    expect(api.tabs.get).not.toHaveBeenCalled();
  });
  it.each(['https://www.pixiv.net/', 'https://www.pixiv.net/en/artworks/42', 'https://www.pixiv.net/users/42/following'])('connects Pixiv from %s', async url => {
    const tab = { id: 42, windowId: 7, url };
    api.tabs.get.mockResolvedValue(tab);
    expect(await getPixivSource(42)).toEqual(tab);
    expect(await getImportSource(42)).toEqual(tab);
  });
  it.each(['https://x.com/home', 'https://www.pixiv.net.evil.test/', 'http://www.pixiv.net/', 'https://www.pixiv.net:444/', 'https://user@www.pixiv.net/'])('rejects invalid Pixiv source %s', async url => {
    api.tabs.get.mockResolvedValue({ id: 42, url });
    await expect(getPixivSource(42)).rejects.toThrow('离开 Pixiv');
  });
});
