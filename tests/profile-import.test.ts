import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const browser = vi.hoisted(() => ({
  tabs: { get: vi.fn() }, scripting: { executeScript: vi.fn() }, storage: { local: { get: vi.fn(), set: vi.fn() } },
}));
vi.mock('wxt/browser', () => ({ browser }));
import { importProfileLinks, pendingProfiles } from '../src/lib/profile-import';
import { ACCOUNTS_STORAGE_KEY } from '../src/lib/storage';
import { xApiPage } from '../src/lib/x-api-page';
import { pixivApiPage } from '../src/lib/pixiv-api-page';

const fetchMock = vi.fn();
const progress = vi.fn();
const variables = (url: string) => JSON.parse(new URL(url).searchParams.get('variables')!);
const xUser = (id: string, handle: string) => ({ result: {
  __typename: 'User', rest_id: id, core: { screen_name: handle, name: 'Artist X' }, profile_bio: { description: 'original' },
} });
const run = (draft: string | undefined, platform: 'x' | 'pixiv' | null, signal = new AbortController().signal) =>
  importProfileLinks(42, { draft, platform, signal, report: progress });
const profile = (userId: string) => Response.json({ error: false, body: {
  userId, name: 'Artist', comment: 'C109\r\nDay 1', imageBig: 'https://i.pximg.net/user-profile/img/1.jpg',
} });
function connect(url: string) {
  browser.tabs.get.mockResolvedValue({ id: 42, url });
  vi.stubGlobal('location', new URL(url));
}
beforeEach(() => {
  vi.resetAllMocks();
  const store = {};
  browser.storage.local.get.mockImplementation(async () => structuredClone(store));
  browser.storage.local.set.mockImplementation(async value => { Object.assign(store, structuredClone(value)); });
  browser.scripting.executeScript.mockImplementation(async ({ func, args }) => {
    const injected = new Function(`return (${func.toString()})`)();
    return [{ result: await injected(...args) }];
  });
  vi.stubGlobal('navigator', { languages: ['en'], locks: { request: (_key: string, _opts: unknown, cb: (lock: object) => unknown) => cb({}) } });
  vi.stubGlobal('document', { cookie: 'ct0=local-test; twid=u%3D123' });
  vi.stubGlobal('__goozXQueries', undefined);
  vi.stubGlobal('fetch', fetchMock);
  connect('https://x.com/home');
});
afterEach(() => vi.unstubAllGlobals());

describe('manual profile imports', () => {
  it('uses the connected site’s current queries for profiles and pins, without fetching the bundle twice', async () => {
    const src = 'https://abs.twimg.com/responsive-web/client-web/main.abc123.js';
    vi.stubGlobal('document', { cookie: 'ct0=local-test; twid=u%3D123', scripts: [{ src }] });
    fetchMock.mockResolvedValueOnce(new Response([
      'queryId:"fresh_user",operationName:"UserByScreenName",operationType:"query",metadata:{featureSwitches:["highlights_tweets_tab_ui_enabled"]}',
      'queryId:"fresh_pins",operationName:"TweetResultsByRestIds",operationType:"query",metadata:{featureSwitches:[]}',
    ].join(','))).mockResolvedValueOnce(Response.json({ data: { user: { result: {
      ...xUser('11', 'art_ist').result, pinned_items: { tweet_ids_str: ['101'] },
    } } } })).mockResolvedValueOnce(Response.json({ data: { tweetResult: [{ result: {
      __typename: 'Tweet', rest_id: '101', legacy: { full_text: 'Day 2' },
    } }] } }));
    const result = await run('https://x.com/art_ist', 'x');
    expect(result.store.accounts[0]?.pinnedPosts?.[0]?.text).toBe('Day 2');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]![1].credentials).toBe('omit');
    expect(fetchMock.mock.calls[1]![0]).toContain('/fresh_user/UserByScreenName?');
    expect(fetchMock.mock.calls[2]![0]).toContain('/fresh_pins/TweetResultsByRestIds?');
    const params = new URL(fetchMock.mock.calls[1]![0]).searchParams;
    expect(JSON.parse(params.get('features')!)).toEqual({ highlights_tweets_tab_ui_enabled: true });
    expect(JSON.parse(params.get('fieldToggles')!)).toEqual({ withPayments: false, withAuxiliaryUserLabels: true });
  });

  it('returns profile results without a following cursor and respects the profile quota', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { user: xUser('5', 'artist') } },
      { headers: { 'x-rate-limit-remaining': '0', 'retry-after': '90' } }));
    const start = Date.now();
    const reply = await xApiPage({ kind: 'profiles', by: 'screen_name', values: ['artist'], readPinned: true });
    expect(reply).toMatchObject({ kind: 'profiles', users: [{ id: '5' }] });
    expect(reply).not.toHaveProperty('nextCursor');
    expect(reply.kind === 'profiles' && reply.waitUntil >= start + 90000).toBe(true);
  });

  it('keeps partial ID results while leaving unavailable accounts pending', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { users: [xUser('1', 'a'), null, { result: { __typename: 'UserUnavailable' } }] },
      errors: [{ code: 50, message: 'private diagnostic' }] }));
    const { store, notice } = await run([1, 2, 3].map(id => `https://x.com/i/user/${id}`).join('\n'), 'x');
    expect(fetchMock.mock.calls[0]![0]).toContain('/UsersByRestIds?');
    expect(variables(fetchMock.mock.calls[0]![0])).toEqual({ userIds: ['1', '2', '3'] });
    expect(pendingProfiles(store.accounts, 'x').map(a => a.platformUserId)).toEqual(['2', '3']);
    expect(notice).not.toContain('private diagnostic');
  });

  it('does not read an unrequested user’s pins and keeps the requested profile if pins are rate limited', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { users: [
      { result: { ...xUser('1', 'unrequested').result, pinned_items: { tweet_ids_str: ['100'] } } },
      { result: { ...xUser('2', 'artist').result, pinned_items: { tweet_ids_str: ['200'] } } },
    ] } })).mockResolvedValueOnce(new Response(null, { status: 429 }));
    const { store, notice } = await run('https://x.com/artist\nhttps://x.com/other', 'x');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(variables(fetchMock.mock.calls[1]![0]).tweetIds).toEqual(['200']);
    expect(store.accounts).toContainEqual(expect.objectContaining({ key: 'x:id:2', bio: 'original' }));
    expect(pendingProfiles(store.accounts, 'x').map(a => a.handle)).toEqual(['other']);
    expect(notice).toContain('HTTP 429');
  });

  it('stops when the profile quota runs out, keeping unsent links available for retry', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { user: xUser('5', 'artist') } },
      { headers: { 'x-rate-limit-remaining': '0', 'retry-after': '60' } }));
    const { store, notice } = await run('https://x.com/artist\nhttps://x.com/i/user/6', 'x');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(notice).toContain('limited');
    expect(pendingProfiles(store.accounts, 'x').map(a => a.key)).toEqual(['x:id:6']);
  });

  it('distinguishes server, format and quota failures while preserving the saved link', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('<html>error</html>'))
      .mockResolvedValueOnce(Response.json({ errors: [{ code: 88 }] }))
      .mockResolvedValueOnce(Response.json({ errors: [{ code: 999, message: 'private diagnostic' }] }));
    expect((await run('https://x.com/example_artist', 'x')).notice).toContain('HTTP 404');
    expect((await run(undefined, 'x')).notice).toContain('Unexpected profile format');
    expect((await run(undefined, 'x')).notice).toContain('limited');
    const result = await run(undefined, 'x');
    expect(result.notice).toContain('X 999');
    expect(result.notice).not.toContain('private diagnostic');
    expect(pendingProfiles(result.store.accounts, 'x')).toHaveLength(1);
  });

  it('saves offline, then enriches only matching links and pins, without reading following or altering its checkpoint', async () => {
    const offline = await run('https://x.com/Name\nhttps://twitter.com/name\nhttps://pixiv.net/users/99\noops', null);
    expect(offline.rejected).toBe('oops');
    expect(offline.store.accounts).toHaveLength(2);
    expect(browser.scripting.executeScript).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ data: { user: { result: { ...xUser('25', 'Name').result,
      avatar: { image_url: 'https://pbs.twimg.com/profile_images/25/avatar.jpg' }, pinned_items: { tweet_ids_str: ['765'] } } } } }))
      .mockResolvedValueOnce(Response.json({ data: { tweetResult: [
      { result: { __typename: 'Tweet', rest_id: '765', legacy: { full_text: '#C109' } } },
    ] } }));
    const x = await run(undefined, 'x');
    expect(variables(fetchMock.mock.calls[0]![0])).toEqual({ screen_name: 'name', withGrokTranslatedBio: true });
    expect(x.store.accounts).toContainEqual(expect.objectContaining({ key: 'x:id:25', displayName: 'Artist X', bio: 'original',
      avatarUrl: 'https://pbs.twimg.com/profile_images/25/avatar.jpg',
      pinnedPosts: [{ id: '765', text: '#C109' }], sources: ['manual', 'api'] }));
    expect(pendingProfiles(x.store.accounts, 'x')).toHaveLength(0);
    expect(pendingProfiles(x.store.accounts, 'pixiv')).toHaveLength(1);
    connect('https://www.pixiv.net/');
    fetchMock.mockResolvedValueOnce(profile('99'));
    const pixiv = await run(undefined, 'pixiv');
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      expect.stringContaining('/UserByScreenName'), expect.stringContaining('TweetResultsByRestIds'), '/ajax/user/99',
    ]);
    expect(pixiv.store.accounts).toHaveLength(2);
    expect(pixiv.store.accounts).toContainEqual(expect.objectContaining({ key: 'pixiv:id:99', displayName: 'Artist',
      bio: 'C109\nDay 1', avatarUrl: 'https://i.pximg.net/user-profile/img/1.jpg' }));
    for (const [write] of browser.storage.local.set.mock.calls) expect(Object.keys(write)).toEqual([ACCOUNTS_STORAGE_KEY]);
  });

  it('batches pasted handles, keeps stable IDs separate and ignores unrequested X identities', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { users: [xUser('6', 'wrong'), xUser('7', 'a')] } }))
      .mockResolvedValueOnce(Response.json({ data: { user: xUser('42', 'artist') } }));
    const result = await run('https://x.com/a\nhttps://x.com/b\nhttps://x.com/i/user/42\nhttps://pixiv.net/users/1', 'x');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toContain('/UsersByScreenNames?');
    expect(variables(fetchMock.mock.calls[0]![0])).toEqual({ screen_names: ['a', 'b'] });
    expect(fetchMock.mock.calls[1]![0]).toContain('/UserByRestId?');
    expect(variables(fetchMock.mock.calls[1]![0])).toEqual({ userId: '42' });
    expect(result.store.accounts.map(a => a.key).sort()).toEqual(['pixiv:id:1', 'x:handle:b', 'x:id:42', 'x:id:7']);
    expect(result.notice).toContain('Couldn’t read 1');
    expect(progress).toHaveBeenLastCalledWith(3, 3);
  });

  it('keeps links on a stale tab or lost permission and allows retry without repasting', async () => {
    connect('https://example.com/');
    const first = await run('https://x.com/artist', 'x');
    expect(first.notice).toContain('expired');
    expect(browser.scripting.executeScript).not.toHaveBeenCalled();
    connect('https://x.com/home');
    browser.scripting.executeScript.mockRejectedValueOnce(new Error('permission'));
    expect((await run(undefined, 'x')).notice).toContain('expired');
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ data: { user: { result: { rest_id: '1',
      legacy: { screen_name: 'artist', description: '' } } } } }));
    expect((await run(undefined, 'x')).store.accounts[0]).toMatchObject({ key: 'x:id:1', bio: '' });
  });

  it('stops on rate limits and keeps partial results without attributing the wrong Pixiv profile', async () => {
    connect('https://www.pixiv.net/');
    fetchMock.mockResolvedValueOnce(profile('2')).mockResolvedValueOnce(profile('2')).mockResolvedValueOnce(new Response(null, { status: 429 }));
    const result = await run([1, 2, 3, 4].map(id => `https://pixiv.net/users/${id}`).join('\n'), 'pixiv');
    expect(pendingProfiles(result.store.accounts, 'pixiv').map(a => a.platformUserId)).toEqual(['1', '3', '4']);
    expect(result.notice).toContain('limited');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('validates lookup arguments inside the authorized tab', async () => {
    expect(await xApiPage({ kind: 'profiles', by: 'screen_name', values: ['a,b'], readPinned: true })).toMatchObject({ kind: 'error' });
    connect('https://www.pixiv.net/');
    expect(await pixivApiPage({ profileId: '../following' })).toMatchObject({ kind: 'error' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops after the current batch and retries only the remaining handles', async () => {
    const controller = new AbortController();
    progress.mockImplementation((done: number) => { if (done === 100) controller.abort(); });
    const links = Array.from({ length: 101 }, (_, i) => `https://x.com/a${i}`);
    fetchMock.mockImplementation(async url => {
      const { screen_name, screen_names } = variables(url);
      const user = (handle: string) => xUser(String(Number(handle.slice(1)) + 1), handle);
      return Response.json({ data: screen_names ? { users: screen_names.map(user) } : { user: user(screen_name) } });
    });
    const stopped = await run(links.join('\n'), 'x', controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pendingProfiles(stopped.store.accounts, 'x').map(a => a.handle)).toEqual(['a100']);
    const retry = await run(undefined, 'x');
    expect(variables(fetchMock.mock.calls[1]![0]).screen_name).toBe('a100');
    expect(retry.store.accounts.filter(a => a.bio === 'original')).toHaveLength(101);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const denied = await run(links[0], 'x');
    expect(denied.store.accounts).toHaveLength(101);
    expect(denied.store.accounts.find(a => a.handle === 'a0')?.bio).toBe('original');
    expect(denied.notice).toContain('sign-in');
  });
});
