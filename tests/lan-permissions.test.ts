import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ manifest: vi.fn(), request: vi.fn() }));
vi.mock('wxt/browser', () => ({ browser: { runtime: { getManifest: mock.manifest }, permissions: { request: mock.request } } }));
import { allowPhoneNetwork, requestDiscoveryAccess } from '../src/lib/lan-permissions';

describe('LAN extension permissions', () => {
  beforeEach(() => { mock.manifest.mockReturnValue({ optional_host_permissions: ['http://*/*'] }); mock.request.mockReset().mockResolvedValue(true); });
  it('requests only the supplied host and preserves the click gesture', async () => {
    const result = allowPhoneNetwork('http://192.168.0.101:47653');
    expect(mock.request).toHaveBeenCalledWith({ origins: ['http://192.168.0.101/*'] });
    await result;
  });
  it('requests discovery permission only when no address was supplied', async () => {
    await allowPhoneNetwork();
    expect(mock.request).toHaveBeenCalledWith({ origins: ['http://*/*'] });
  });
  it('starts discovery permission in the click handler and allows manual fallback after refusal', async () => {
    mock.request.mockResolvedValueOnce(false);
    const access = requestDiscoveryAccess();
    expect(mock.request).toHaveBeenCalledWith({ origins: ['http://*/*'] });
    await expect(access).resolves.toContain('手动填写');
    await expect(requestDiscoveryAccess()).resolves.toBeNull();
  });
  it('explains reload instead of attempting an undeclared permission', async () => {
    mock.manifest.mockReturnValue({});
    await expect(allowPhoneNetwork()).rejects.toThrow('重新加载 gooz');
    expect(mock.request).not.toHaveBeenCalled();
  });
  it('handles stale configuration errors and permission refusal', async () => {
    mock.request.mockRejectedValueOnce(new Error('Only permissions specified in the manifest may be requested.'));
    await expect(allowPhoneNetwork()).rejects.toThrow('仅刷新页面不够');
    mock.request.mockResolvedValueOnce(false);
    await expect(allowPhoneNetwork()).rejects.toThrow('未允许连接');
  });
});
