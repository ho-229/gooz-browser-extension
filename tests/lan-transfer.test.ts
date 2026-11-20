import { afterEach, describe, expect, it, vi } from 'vitest';
import { derivePairingKey, discoverPhones, normalizePhoneAddress, openEnvelope, phoneDiscoveryTargets, PhoneConnection, seal, toBase64 } from '../src/lib/lan-transfer';

describe('LAN transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(['192.168.0.101:47653', 'http://192.168.0.101:47653/', '192.168.0.101'])('normalizes the phone address %s', input => {
    expect(normalizePhoneAddress(input)).toBe('http://192.168.0.101:47653');
  });
  it.each(['https://192.168.0.101', 'example.com', '8.8.8.8:47653', '192.168.1.1@evil.test', '192.168.1.1/path', '192.168.1.1?x', '192.168.01.1', '192.168.1.999', '192.168.1.1:80', '192.168.1.1:99999', '0x7f000001'])('rejects nonlocal or ambiguous targets %s', input => {
    expect(() => normalizePhoneAddress(input)).toThrow();
  });
  it('round trips encrypted Unicode and binds route and direction', async () => {
    const key = await derivePairingKey('1234 5678', toBase64(new Uint8Array(16).fill(7)));
    const payload = { bio: '画师🎨 Ｃ１０５ 東Ａ-01a' };
    const encrypted = await seal(key, 'session:/v1/import', new TextEncoder().encode(JSON.stringify(payload)));
    expect(encrypted.data).not.toContain('画师');
    expect(await openEnvelope(key, 'session:/v1/import', encrypted)).toEqual(payload);
    await expect(openEnvelope(key, 'session:/v1/import:response', encrypted)).rejects.toThrow();
    await expect(openEnvelope(key, 'session:/v1/pair', encrypted)).rejects.toThrow();
  });
  it('does not send account data to an unrecognized server or different device', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ protocol: 1, deviceId: crypto.randomUUID(), sessionId: crypto.randomUUID(), salt: toBase64(new Uint8Array(16)) })));
    vi.stubGlobal('fetch', fetch);
    await expect(PhoneConnection.connect('192.168.0.101', { address: '', deviceId: crypto.randomUUID(), clientId: crypto.randomUUID(), secret: toBase64(new Uint8Array(32)) }, '', new AbortController().signal)).rejects.toThrow('配对码');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![1].method).toBe('GET');
  });
  it('explains a connection lost while reading the response', async () => {
    const body = new ReadableStream({ start(controller) { controller.error(new TypeError('Failed to fetch')); } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
    await expect(PhoneConnection.connect('192.168.0.101', null, '12345678', new AbortController().signal))
      .rejects.toThrow('无法连接手机');
  });
  it('bounds unexpected server responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(' '.repeat(65537))));
    await expect(PhoneConnection.connect('192.168.0.101', null, '12345678', new AbortController().signal)).rejects.toThrow('格式无效');
  });
  it('bounds discovery to private targets and prioritizes the remembered endpoint', () => {
    const targets = phoneDiscoveryTargets('10.42.3.27:50231');
    expect(targets[0]).toBe('http://10.42.3.27:50231');
    expect(targets.length).toBeLessThan(1800);
    expect(targets).toContain('http://10.42.3.254:47653');
    expect(targets).not.toContain('http://10.42.4.1:47653');
    expect(new Set(targets).size).toBe(targets.length);
    for (const target of targets) expect(normalizePhoneAddress(target)).toBe(target);
    expect(() => phoneDiscoveryTargets('8.8.8.8')).toThrow();
  });
  it('discovers only valid gooz receivers without posting data or credentials', async () => {
    const id = crypto.randomUUID();
    const hello = { service: 'gooz', protocol: 1, deviceId: id, sessionId: crypto.randomUUID(), salt: toBase64(new Uint8Array(16)), deviceName: '测试手机' };
    const fetch = vi.fn(async (url: string) => new Response(JSON.stringify(
      url.startsWith('http://192.168.0.101:') ? hello : { ...hello, service: 'unrelated' },
    )));
    vi.stubGlobal('fetch', fetch);
    const found = await discoverPhones('192.168.0.101', new AbortController().signal);
    expect(found).toEqual([{ address: 'http://192.168.0.101:47653', deviceId: id, name: '测试手机' }]);
    for (const call of fetch.mock.calls as unknown as [string, RequestInit][]) {
      expect(call[0]).toMatch(/:47653\/v1\/hello$/);
      expect(call[1]).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
      expect(call[1].body).toBeUndefined();
    }
  });
  it('cancels in-flight discovery and starts no further probes', async () => {
    const abort = new AbortController();
    const fetch = vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const result = discoverPhones('', abort.signal);
    expect(fetch).toHaveBeenCalledTimes(24);
    abort.abort();
    expect(await result).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(24);
  });
});
