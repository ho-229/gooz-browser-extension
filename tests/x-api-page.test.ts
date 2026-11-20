import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { xApiPage } from '../src/lib/x-api-page';

const fetchMock = vi.fn();
let page: { cookie: string; scripts?: { src: string }[] };
function tweet(id: string, text: string, extra: Record<string, unknown> = {}) {
  return { result: { __typename: 'Tweet', rest_id: id, legacy: { full_text: text, created_at: '2026-11-01T12:00:00Z' }, ...extra } };
}
function pins(...items: unknown[]) { return response({ data: { tweetResult: items } }); }
function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-03T12:00:00Z')); fetchMock.mockReset();
  page = { cookie: 'ct0=local-session-secret; twid=u%3D12345' };
  vi.stubGlobal('document', page); vi.stubGlobal('location', new URL('https://x.com/owner/following'));
  vi.stubGlobal('fetch', fetchMock); vi.stubGlobal('__goozPinQuery', undefined);
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('X authenticated page adapter', () => {
  it('preserves hashtags in regular and long-form pinned text', async () => {
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7', '8'] }], next_cursor_str: '0' }))
      .mockResolvedValueOnce(pins(tweet('7', '1日目 東A21ab\n#C109'), tweet('8', 'truncated', {
        note_tweet: { note_tweet_results: { result: { text: '2日目 南b15b\n#C109' } } },
      })));
    expect(await xApiPage('page', '12345')).toMatchObject({ users: [{ pinnedPosts: [
      { id: '7', text: '1日目 東A21ab\n#C109' }, { id: '8', text: '2日目 南b15b\n#C109' },
    ] }] });
  });
  it('batch-resolves only explicit pinned IDs, preserving full text and post dates', async () => {
    fetchMock.mockResolvedValueOnce(response({ users: [
      { id_str: '1', pinned_tweet_ids_str: ['9007199254740999'] },
      { id_str: '2', pinned_tweet_ids_str: [] },
      { id_str: '3', status: { id_str: '8', text: 'Newest post is not pinned' } },
    ], next_cursor_str: '0' })).mockResolvedValueOnce(pins(tweet('9007199254740999', 'C109\n1日目 東A01a\n2日目 西あ02a'), tweet('8', 'unrequested')));
    const injected = new Function(`return (${xApiPage.toString()});`)() as typeof xApiPage;
    const result = await injected('page', '12345');
    if (result.kind !== 'page') throw Error('page');
    expect(result.users[0]?.pinnedPosts).toEqual([{ id: '9007199254740999', text: 'C109\n1日目 東A01a\n2日目 西あ02a', createdAt: '2026-11-01T12:00:00.000Z' }]);
    expect(result.users[1]?.pinnedPosts).toEqual([]);
    expect(result.users[2]?.pinnedPosts).toBeUndefined();
    expect(result.pinIssue).toBeUndefined();
    const url = new URL(fetchMock.mock.calls[1]![0]);
    expect(url.pathname).toBe('/i/api/graphql/yW_CmYWEKwaOpAEHpNSReg/TweetResultsByRestIds');
    expect(JSON.parse(url.searchParams.get('variables')!).tweetIds).toEqual(['9007199254740999']);
  });
  it('keeps the imported page when pins are rate limited and reports a cooldown', async () => {
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '99' }))
      .mockResolvedValueOnce(response({}, 429, { 'retry-after': '1800' }));
    const result = await xApiPage('page', '12345');
    expect(result).toMatchObject({ kind: 'page', nextCursor: '99', pinRetryAt: Date.now() + 1800000, pinIssue: { code: 'rate-limit', status: 429 } });
    if (result.kind !== 'page') throw Error('page');
    expect(result.users[0]?.pinnedPosts).toBeUndefined();
    fetchMock.mockClear();
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '0' }));
    expect(await xApiPage('page', '12345', '-1', false)).toMatchObject({ pinIssue: { code: 'cooldown' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([
    [403, { errors: [{ code: 220 }] }, 'denied', 220],
    [404, {}, 'unavailable', undefined],
    [200, { errors: [{ code: 88 }] }, 'rate-limit', 88],
    [200, { errors: [{ code: 89 }] }, 'denied', 89],
    [200, {}, 'response', undefined],
  ] as const)('retains the actual pin failure for HTTP %s', async (status, body, code, apiCode) => {
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '0' }))
      .mockResolvedValueOnce(response(body, status));
    const result = await xApiPage('page', '12345');
    expect(result).toMatchObject({ kind: 'page', users: [{ id: '1' }], pinIssue: { code, status, ...(apiCode === undefined ? {} : { apiCode }) } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).not.toContain('local-session-secret');
  });
  it('distinguishes missing pin metadata, known no-pin accounts, and unavailable post text', async () => {
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1' }], next_cursor_str: '0' }));
    const unknown = await xApiPage('page', '12345');
    expect(unknown).not.toHaveProperty('pinIssue');
    expect(unknown).toMatchObject({ users: [{ id: '1' }] });
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: [] }], next_cursor_str: '0' }));
    const noPin = await xApiPage('page', '12345');
    expect(noPin).toMatchObject({ users: [{ pinnedPosts: [] }] });
    expect(noPin).not.toHaveProperty('pinIssue');
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '0' }))
      .mockResolvedValueOnce(pins());
    expect(await xApiPage('page', '12345')).toMatchObject({ pinIssue: { code: 'missing' } });
  });
  it('gives pins a separate timeout after a slow following response and keeps the imported accounts', async () => {
    fetchMock.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '0' })), 19000)))
      .mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    let done = false;
    const result = xApiPage('page', '12345').then(value => { done = true; return value; });
    await vi.advanceTimersByTimeAsync(20000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(19000);
    expect(await result).toMatchObject({ kind: 'page', users: [{ id: '1' }], pinIssue: { code: 'timeout' } });
    expect(vi.getTimerCount()).toBe(0);
  });
  it('unwraps visibility results and reads long-form text without mixing in quoted posts', async () => {
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7', '8'] }], next_cursor_str: '0' }))
      .mockResolvedValueOnce(pins(
        { result: { __typename: 'TweetWithVisibilityResults', tweet: tweet('7', 'truncated', {
          note_tweet: { note_tweet_results: { result: { text: 'C109 1日目 東A01a、2日目 西あ02a' } } },
          quoted_status_result: tweet('10', 'C108 unrelated quote'),
        }).result } },
        tweet('8', 'C109 complete body'),
      ));
    const result = await xApiPage('page', '12345');
    expect(result).toMatchObject({ kind: 'page', users: [{ pinnedPosts: [
      { id: '7', text: 'C109 1日目 東A01a、2日目 西あ02a' }, { id: '8', text: 'C109 complete body' },
    ] }] });
    expect(JSON.stringify(result)).not.toContain('unrelated quote');
  });
  it('uses the current public web bundle once and never sends credentials to it', async () => {
    const src = 'https://abs.twimg.com/responsive-web/client-web/main.abcdef.js';
    page.scripts = [{ src }];
    const users = { users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '0' };
    fetchMock.mockResolvedValueOnce(response(users)).mockResolvedValueOnce(new Response('queryId:"current_query",operationName:"TweetResultsByRestIds",operationType:"query",metadata:{featureSwitches:["longform_notetweets_consumption_enabled","new_flag_enabled"]}'))
      .mockResolvedValueOnce(pins(tweet('7', 'C109')))
      .mockResolvedValueOnce(response(users)).mockResolvedValueOnce(pins(tweet('7', 'C109')));
    const injected = new Function(`return (${xApiPage.toString()});`)() as typeof xApiPage;
    await injected('page', '12345');
    await injected('page', '12345');
    expect(fetchMock.mock.calls.filter(([url]) => url === src)).toHaveLength(1);
    const options = fetchMock.mock.calls[1]![1];
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
    expect(options.headers).toBeUndefined();
    const url = new URL(fetchMock.mock.calls[2]![0]);
    expect(url.pathname).toContain('/current_query/TweetResultsByRestIds');
    expect(JSON.parse(url.searchParams.get('features')!)).toEqual({ longform_notetweets_consumption_enabled: true, new_flag_enabled: false });
    expect(fetchMock.mock.calls[4]![0]).toBe(fetchMock.mock.calls[2]![0]);
  });
  it('does not fetch untrusted script origins or evaluate script contents', async () => {
    page.scripts = [{ src: 'https://abs.twimg.com.evil.test/main.fake.js' }, { src: 'http://127.0.0.1/main.fake.js' }];
    fetchMock.mockResolvedValueOnce(response({ users: [{ id_str: '1', pinned_tweet_ids_str: ['7'] }], next_cursor_str: '0' }))
      .mockResolvedValueOnce(pins(tweet('7', 'C109')));
    expect(await xApiPage('page', '12345')).toMatchObject({ users: [{ pinnedPosts: [{ id: '7' }] }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => new URL(url).origin === 'https://x.com')).toBe(true);
  });
  it('deduplicates pins into bounded batches and stops immediately when pin quota is exhausted', async () => {
    const users = Array.from({ length: 101 }, (_, i) => ({ id_str: String(i + 1), pinned_tweet_ids_str: [String(i % 100 + 1000)] }));
    fetchMock.mockResolvedValueOnce(response({ users, next_cursor_str: '0' }))
      .mockResolvedValueOnce(response({ data: { tweetResult: Array.from({ length: 50 }, (_, i) => tweet(String(i + 1000), 'C109')) } }, 200, { 'x-rate-limit-remaining': '0', 'retry-after': '120' }));
    const result = await xApiPage('page', '12345');
    expect(result).toMatchObject({ kind: 'page', pinRetryAt: Date.now() + 120000, pinIssue: { code: 'rate-limit' } });
    if (result.kind !== 'page') throw Error('page');
    expect(result.users.filter(user => user.pinnedPosts?.length)).toHaveLength(51);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(new URL(fetchMock.mock.calls[1]![0]).searchParams.get('variables')!).tweetIds).toHaveLength(50);
  });
  it('keeps CDN avatars in the serialized page adapter and ignores invalid image URLs', async () => {
    const injected = new Function(`return (${xApiPage.toString()});`)() as typeof xApiPage;
    const avatarUrl = 'https://pbs.twimg.com/profile_images/99/avatar_normal.jpg';
    fetchMock.mockResolvedValue(response({ users: [
      { id_str: '1', profile_image_url_https: avatarUrl },
      { id_str: '2', profile_image_url_https: 'http://127.0.0.1/private' },
      { id_str: '3', profile_image_url_https: 'https://pbs.twimg.com.evil.test/a.jpg' },
      { id_str: '4', profile_image_url_https: avatarUrl + '#fragment' },
    ], next_cursor_str: '0' }));
    const result = await injected('page', '12345');
    if (result.kind !== 'page') throw new Error('Expected page');
    expect(result.users[0]?.avatarUrl).toBe(avatarUrl);
    expect(result.users.slice(1).every(user => !user.avatarUrl)).toBe(true);
  });

  it('extracts a bounded display name and biography without returning unrelated profile fields', async () => {
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '99', screen_name: 'Artist', name: '  雨后画室  ', description: '  插画\r\nC105 東A-01a  ', location: 'not-collected' }], next_cursor_str: '0' }));
    const result = await xApiPage('page', '12345');
    expect(result).toMatchObject({ users: [{ id: '99', handle: 'artist', name: '雨后画室', bio: '插画\nC105 東A-01a' }] });
    expect(JSON.stringify(result)).not.toContain('not-collected');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '99', name: 'x'.repeat(300), description: '文'.repeat(6000) }], next_cursor_str: '0' }));
    expect(await xApiPage('page', '12345')).toMatchObject({ users: [{ name: 'x'.repeat(200), bio: '文'.repeat(5000) }] });
  });
  it('distinguishes a cleared biography from unavailable profile data', async () => {
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '1', description: ' \n ' }, { id_str: '2' }, { id_str: '3', description: null }, { id_str: '4', description: { html: 'invalid' } }], next_cursor_str: '0' }));
    const result = await xApiPage('page', '12345');
    expect(result).toMatchObject({ users: [
      { id: '1', handle: null, bio: '' }, { id: '2', handle: null }, { id: '3', handle: null }, { id: '4', handle: null },
    ] });
    if (result.kind !== 'page') throw new Error('Expected page');
    expect(result.users.slice(1).every(user => !('bio' in user))).toBe(true);
  });
  it.each(['/home', '/artist', '/artist/status/123', '/artist/followers'])('imports the logged-in owner from %s without requiring following', async path => {
    vi.stubGlobal('location', new URL(`https://x.com${path}`));
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '99', screen_name: 'artist' }], next_cursor_str: '0' }));
    expect(await xApiPage('session')).toEqual({ kind: 'session', ownerId: '12345' });
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'page', ownerId: '12345' });
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('user_id')).toBe('12345');
  });
  it.each(['http://x.com/home', 'https://x.com:8443/home'])('rejects a nonstandard origin %s', async url => {
    vi.stubGlobal('location', new URL(url));
    expect(await xApiPage('session')).toEqual({ kind: 'error', code: 'source' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('returns only the session owner ID, never credentials', async () => {
    expect(await xApiPage('session')).toEqual({ kind: 'session', ownerId: '12345' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('remains self-contained after Chrome-style function serialization', async () => {
    const injected = new Function(`return (${xApiPage.toString()});`)() as typeof xApiPage;
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '99', screen_name: 'artist' }], next_cursor_str: '0' }));
    expect(await injected('page', '12345')).toMatchObject({ kind: 'page', users: [{ id: '99', handle: 'artist' }], nextCursor: null });
  });
  it('reads only the logged-in account through a fixed same-origin GET and preserves string IDs', async () => {
    fetchMock.mockResolvedValue(response({ users: [{ id_str: '1234567890123456789', screen_name: 'Artist' }], next_cursor_str: '9876543210123456789' }));
    const result = await xApiPage('page', '12345', '-1');
    expect(result).toMatchObject({ kind: 'page', ownerId: '12345', users: [{ id: '1234567890123456789', handle: 'artist' }], nextCursor: '9876543210123456789' });
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(new URL(url).origin).toBe('https://x.com');
    expect(new URL(url).pathname).toBe('/i/api/1.1/friends/list.json');
    expect(new URL(url).searchParams.get('count')).toBe('200');
    expect(new URL(url).searchParams.get('user_id')).toBe('12345');
    expect(options).toMatchObject({ method: 'GET', credentials: 'same-origin', redirect: 'error' });
    expect(JSON.stringify(result)).not.toContain('local-session-secret');
    expect(result).toMatchObject({ waitUntil: 0 });
  });
  it('refuses another owner, invalid cursor, missing login, and unrelated sites without a request', async () => {
    expect(await xApiPage('page', '67890')).toEqual({ kind: 'error', code: 'account-changed' });
    expect(await xApiPage('page', '12345', 'cursor&user_id=9')).toEqual({ kind: 'error', code: 'response' });
    page.cookie = ''; expect(await xApiPage('session')).toEqual({ kind: 'error', code: 'auth' });
    vi.stubGlobal('location', new URL('https://x.com.evil.test/owner/following'));
    expect(await xApiPage('session')).toEqual({ kind: 'error', code: 'source' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([401, 403])('stops on HTTP %s without retrying or switching endpoints', async status => {
    fetchMock.mockResolvedValue(response({}, status));
    expect(await xApiPage('page', '12345')).toEqual({ kind: 'error', code: 'auth' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('honors the later of Retry-After and rate-limit reset', async () => {
    const now = Date.now();
    fetchMock.mockResolvedValue(response({}, 429, { 'retry-after': '120', 'x-rate-limit-reset': String((now + 180000) / 1000) }));
    expect(await xApiPage('page', '12345')).toEqual({ kind: 'rate-limit', ownerId: '12345', waitUntil: now + 181000 });
  });
  it('honors short Retry-After values without an arbitrary 60-second floor', async () => {
    fetchMock.mockResolvedValue(response({}, 429, { 'retry-after': '2' }));
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'rate-limit', waitUntil: Date.now() + 2000 });
  });
  it.each([-300000, 300000])('corrects a %s ms clock difference using the server Date', async difference => {
    const now = Date.now(); const serverNow = now + difference;
    fetchMock.mockResolvedValue(response({}, 429, {
      date: new Date(serverNow).toUTCString(),
      'x-rate-limit-reset': String((serverNow + 3000) / 1000),
      'retry-after': new Date(serverNow + 6000).toUTCString(),
    }));
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'rate-limit', waitUntil: now + 6000 });
  });
  it('does not busy-retry when Retry-After is zero', async () => {
    fetchMock.mockResolvedValue(response({}, 429, { 'retry-after': '0' }));
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'rate-limit', waitUntil: Date.now() + 1000 });
  });
  it('ignores expired or malformed retry timestamps', async () => {
    fetchMock.mockResolvedValue(response({}, 429, { 'retry-after': 'invalid', 'x-rate-limit-reset': String((Date.now() - 2000) / 1000) }));
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'rate-limit', waitUntil: Date.now() + 900000 });
  });
  it('uses a 15-minute cooldown when 429 has no usable headers', async () => {
    fetchMock.mockResolvedValue(response({}, 429));
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'rate-limit', waitUntil: Date.now() + 900000 });
  });
  it('respects successful responses with no remaining quota', async () => {
    fetchMock.mockResolvedValue(response({ users: [], next_cursor_str: '0' }, 200, { 'x-rate-limit-remaining': '0', 'retry-after': '120' }));
    expect(await xApiPage('page', '12345')).toMatchObject({ kind: 'page', nextCursor: null, waitUntil: Date.now() + 120000 });
  });
  it.each([
    { users: [] },
    { users: [], next_cursor_str: 'invalid' },
    { users: [{ id: 9007199254740992, screen_name: 'artist' }], next_cursor_str: '0' },
    { users: null, next_cursor_str: '0' },
    { users: [], next_cursor_str: '0', errors: [{ code: 999 }] },
  ])('does not treat malformed or partial success as a complete list: %j', async body => {
    fetchMock.mockResolvedValue(response(body));
    expect(await xApiPage('page', '12345')).toEqual({ kind: 'error', code: 'response' });
  });
  it('drops a response if the login changes while fetching', async () => {
    fetchMock.mockImplementation(async () => { page.cookie = 'ct0=new; twid=u%3D67890'; return response({ users: [], next_cursor_str: '0' }); });
    expect(await xApiPage('page', '12345')).toEqual({ kind: 'error', code: 'account-changed' });
  });
  it('aborts a hung request after 20 seconds without automatic retries', async () => {
    fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const result = xApiPage('page', '12345');
    await vi.advanceTimersByTimeAsync(20000);
    expect(await result).toEqual({ kind: 'error', code: 'network' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
