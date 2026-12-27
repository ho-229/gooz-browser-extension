import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_STORE, parseProfileLines } from '../src/lib/accounts';
import { derivePairingKey, discoverPhones, normalizePhoneAddress, openEnvelope, PairingRequired, phoneDiscoveryTargets, PhoneConnection, seal, toBase64 } from '../src/lib/lan-transfer';

function receiver() {
  const deviceId = crypto.randomUUID();
  const hello = { service: 'gooz', protocol: 1, deviceId, sessionId: crypto.randomUUID(), salt: toBase64(new Uint8Array(16)), deviceName: 'Pixel', pairCheck: true };
  const saved = { deviceId, clientId: crypto.randomUUID(), secret: toBase64(new Uint8Array(32)), address: 'http://192.168.0.101:47653' };
  return { hello, saved, signal: new AbortController().signal };
}

describe('LAN transport', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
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
  it('does not send account data to an unrecognized server', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ protocol: 1, deviceId: crypto.randomUUID(), sessionId: crypto.randomUUID(), salt: toBase64(new Uint8Array(16)) })));
    vi.stubGlobal('fetch', fetch);
    await expect(PhoneConnection.connect('192.168.0.101', null, '12345678', new AbortController().signal)).rejects.toThrow('兼容');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![1].method).toBe('GET');
  });
  it('checks a remembered device without searching other addresses or sending accounts', async () => {
    const { hello, saved, signal } = receiver();
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/v1/hello')) return Response.json(hello);
      const aad = hello.sessionId + ':/v1/check';
      const request = await openEnvelope(key, aad, JSON.parse(String(init.body)));
      expect(request).toEqual({ challenge: expect.stringMatching(/^[a-f0-9-]{36}$/) });
      return Response.json(await seal(key, aad + ':response', new TextEncoder().encode(JSON.stringify(request))));
    });
    vi.stubGlobal('fetch', fetch);
    const found = await discoverPhones(saved.address, signal);
    expect(found).toEqual([{ address: saved.address, deviceId: saved.deviceId, name: 'Pixel' }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await PhoneConnection.inspect(found[0]!.address, saved, signal)).toEqual({ ...found[0], needsCode: false });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/v1/hello', '/v1/hello', '/v1/check'].map(route => saved.address + route));
    expect(fetch.mock.calls[2]![1].headers).toMatchObject({ 'X-Gooz-Client': saved.clientId });
  });
  it('finds a remembered phone opened late even while the other addresses are still pending', async () => {
    vi.useFakeTimers();
    const { saved, hello } = receiver();
    let ready = false;
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url === saved.address + '/v1/hello') {
        if (ready) return Response.json(hello);
        throw new TypeError('Receiver closed');
      }
      return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(), { once: true }));
    });
    vi.stubGlobal('fetch', fetch);
    const result = discoverPhones(saved.address, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(5100);
    ready = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toEqual([{ address: saved.address, deviceId: saved.deviceId, name: 'Pixel' }]);
    expect(fetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('revisits missed phones on first use and lets the user choose between receivers', async () => {
    vi.useFakeTimers();
    const { hello } = receiver();
    const second = { ...hello, deviceId: crypto.randomUUID() };
    let ready = false;
    vi.stubGlobal('fetch', async (url: string) => {
      if (ready && url.startsWith('http://192.168.0.1:')) return Response.json(hello);
      if (ready && url.startsWith('http://192.168.0.2:')) return Response.json(second);
      throw new TypeError('Offline');
    });
    const result = discoverPhones('', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(2000);
    ready = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await result).map(phone => phone.deviceId).sort()).toEqual([hello.deviceId, second.deviceId].sort());
    expect(vi.getTimerCount()).toBe(0);
  });
  it('requires a code for a reinstalled app at the same address before posting any data', async () => {
    const { hello, saved, signal } = receiver();
    hello.deviceId = crypto.randomUUID();
    const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json(hello));
    vi.stubGlobal('fetch', fetch);
    const [found] = await discoverPhones(saved.address, signal);
    expect(await PhoneConnection.inspect(found!.address, saved, signal)).toMatchObject({ deviceId: hello.deviceId, needsCode: true });
    await expect(PhoneConnection.connect(saved.address, saved, '12345678', signal, saved.deviceId)).rejects.toBeInstanceOf(PairingRequired);
    expect(fetch.mock.calls).toHaveLength(3);
    for (const [url, init] of fetch.mock.calls) {
      expect(url).toBe(saved.address + '/v1/hello');
      expect(init).toMatchObject({ method: 'GET', headers: {} });
    }
  });
  it('prompts for a code when the phone has forgotten or replaced its pairing', async () => {
    const { hello, saved, signal } = receiver();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(hello)).mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    expect(await PhoneConnection.inspect(saved.address, saved, signal)).toMatchObject({ needsCode: true });
    expect(fetch.mock.calls[1]![0]).toBe(saved.address + '/v1/check');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('identifies an expired pairing on older receivers without replaying an upload', async () => {
    const { hello, saved, signal } = receiver();
    const older = { ...hello, pairCheck: undefined };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(older)).mockResolvedValueOnce(Response.json(older))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    expect(await PhoneConnection.inspect(saved.address, saved, signal)).toMatchObject({ needsCode: false });
    const connection = await PhoneConnection.connect(saved.address, saved, '', signal);
    const { accounts } = parseProfileLines('https://x.com/example');
    await expect(connection.send({ ...EMPTY_STORE, accounts }, crypto.randomUUID())).rejects.toBeInstanceOf(PairingRequired);
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/v1/hello', '/v1/hello', '/v1/import']);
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
  it('stops retries and the delayed network search when the dialog closes', async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    const fetch = vi.fn().mockRejectedValue(new TypeError('Offline'));
    vi.stubGlobal('fetch', fetch);
    const result = discoverPhones(receiver().saved.address, stop.signal);
    await vi.advanceTimersByTimeAsync(1200);
    stop.abort();
    expect(await result).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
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
