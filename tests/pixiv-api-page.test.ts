import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pixivApiPage } from '../src/lib/pixiv-api-page';

const fetchMock = vi.fn();
const html = (marker = "user_id:'12345'") => new Response(`<html><head><script>${marker}</script></head><body><a href='/users/999'>Artist</a></body></html>`);
const data = (users: unknown[] = [{ userId: '99', userName: '  Artist  ', privateData: 'discard' }], total = 1) => ({ error: false, body: { users, total } });
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-04T12:00:00Z'));
  vi.stubGlobal('location', new URL('https://www.pixiv.net/users/999'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Pixiv web adapter', () => {
  it('extracts avatars without extra per-account requests', async () => {
    const avatarUrl = 'https://i.pximg.net/user-profile/img/2026/01/01/00/00/00/123_50.jpg';
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(data([
      { userId: '1', profileImageUrl: avatarUrl }, { userId: '2', profileImageUrl: 'file:///private' },
      { userId: '3', profileImageUrl: avatarUrl + '#fragment' },
    ], 3)));
    const injected = new Function(`return (${pixivApiPage.toString()})`)() as typeof pixivApiPage;
    const result = await injected('page', '12345');
    if (result.kind !== 'page') throw new Error('Expected page');
    expect(result.users[0]?.avatarUrl).toBe(avatarUrl);
    expect(result.users[1]?.avatarUrl).toBeUndefined();
    expect(result.users[2]?.avatarUrl).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["user_id:'12345'", 'user_id: "12345"', "'user_id', '12345'", "'user_id', 12345", "'user_id', '12345'; user_id:'12345'"])(
    'reads the logged-in owner from fresh head scripts: %s', async marker => {
      fetchMock.mockResolvedValueOnce(html(marker));
      expect(await pixivApiPage('session')).toEqual({ kind: 'session', ownerId: '12345' });
      expect(fetchMock.mock.calls[0]?.[0]).toBe('https://www.pixiv.net/');
    });
  it.each(['https://www.pixiv.net.evil.test/', 'http://www.pixiv.net/', 'https://www.pixiv.net:444/', 'https://x.com/'])(
    'rejects other origins %s', async url => {
      vi.stubGlobal('location', new URL(url));
      expect(await pixivApiPage('session')).toMatchObject({ code: 'source' });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  it('rejects missing or conflicting login markers without using the viewed artist ID', async () => {
    fetchMock.mockResolvedValueOnce(html('')).mockResolvedValueOnce(html("user_id:'12345'; user_id:'67890'"));
    expect(await pixivApiPage('session')).toMatchObject({ code: 'auth' });
    expect(await pixivApiPage('session')).toMatchObject({ code: 'auth' });
    fetchMock.mockResolvedValueOnce(new Response("<head></head><body><script>user_id:'12345'</script></body>"));
    expect(await pixivApiPage('session')).toMatchObject({ code: 'auth' });
  });
  it('can be serialized for scripting.executeScript without module dependencies', async () => {
    const injected = new Function(`return (${pixivApiPage.toString()})`)() as typeof pixivApiPage;
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(data()));
    expect(await injected('page', '12345')).toMatchObject({ kind: 'page', users: [{ id: '99', name: 'Artist' }] });
  });
  it('requests a fixed same-origin private page and only returns IDs, names and biographies', async () => {
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(data([{ userId: '1234567890123456789', userName: ' A ', userComment: '  水彩\r\nCOMITIA150  ', token: 'secret' }], 105)));
    const result = await pixivApiPage('page', '12345', 'hide', 100);
    expect(result).toEqual({ kind: 'page', ownerId: '12345', users: [{ id: '1234567890123456789', name: 'A', bio: '水彩\nCOMITIA150' }], total: 105, scope: 'hide', offset: 100 });
    const [url, options] = fetchMock.mock.calls[1]!;
    expect(new URL(url).pathname).toBe('/ajax/user/12345/following');
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ limit: '100', offset: '100', rest: 'hide', tag: '', lang: 'zh' });
    expect(options).toMatchObject({ credentials: 'same-origin', redirect: 'error', method: 'GET', cache: 'no-store' });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('bounds biographies and distinguishes an empty biography from a missing or malformed field', async () => {
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(data([
      { userId: '1', userComment: '文'.repeat(6000) }, { userId: '2', userComment: '  ' },
      { userId: '3' }, { userId: '4', userComment: null }, { userId: '5', userComment: {} },
    ], 5)));
    const result = await pixivApiPage('page', '12345');
    if (result.kind !== 'page') throw new Error('Expected page');
    expect(result.users).toEqual([
      { id: '1', name: null, bio: '文'.repeat(5000) }, { id: '2', name: null, bio: '' },
      { id: '3', name: null }, { id: '4', name: null }, { id: '5', name: null },
    ]);
  });
  it('checks for changed login before every batch', async () => {
    fetchMock.mockResolvedValueOnce(html("user_id:'67890'"));
    expect(await pixivApiPage('page', '12345')).toMatchObject({ code: 'account-changed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER])('rejects unsafe offset %s', async offset => {
    expect(await pixivApiPage('page', '12345', 'show', offset)).toMatchObject({ code: 'response' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([401, 403])('stops on HTTP %s', async status => {
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json({}, status));
    expect(await pixivApiPage('page', '12345')).toMatchObject({ code: 'auth' });
  });
  it('honors server-adjusted Retry-After and uses a fallback for missing headers', async () => {
    const now = Date.now(); const serverNow = now + 300000;
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json({}, 429, { date: new Date(serverNow).toUTCString(), 'retry-after': new Date(serverNow + 2000).toUTCString() }));
    expect(await pixivApiPage('page', '12345')).toMatchObject({ kind: 'rate-limit', ownerId: '12345', waitUntil: now + 2000 });
    fetchMock.mockResolvedValueOnce(json({}, 429));
    expect(await pixivApiPage('page', '12345')).toMatchObject({ waitUntil: now + 900000 });
  });
  it.each([{ error: false }, data([], -1), data([], 1.5), data([{ userId: Number.MAX_SAFE_INTEGER + 1 }]), data([{ userId: '0' }]), data([{ userId: '1' }], 0), { body: { users: [], total: 0 } }])(
    'rejects malformed pages %j', async body => {
      fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(body));
      expect(await pixivApiPage('page', '12345')).toMatchObject({ code: 'response' });
    });
  it('accepts a well-formed empty list and safe numeric IDs', async () => {
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(data([], 0)));
    expect(await pixivApiPage('page', '12345')).toMatchObject({ kind: 'page', users: [], total: 0 });
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValueOnce(json(data([{ userId: 99, userName: '' }])));
    expect(await pixivApiPage('page', '12345')).toMatchObject({ users: [{ id: '99', name: null }] });
  });
  it('aborts a hung request within 20 seconds', async () => {
    fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('timeout')))));
    const pending = pixivApiPage('session');
    await vi.advanceTimersByTimeAsync(20000);
    expect(await pending).toMatchObject({ code: 'network' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
