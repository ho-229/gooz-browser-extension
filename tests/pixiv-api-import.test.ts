import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ tabs: { get: vi.fn() }, scripting: { executeScript: vi.fn() }, storage: { local: { get: vi.fn(), set: vi.fn() } } }));
vi.mock('wxt/browser', () => ({ browser: api }));
import { importPixivFollowing, PIXIV_API_JOB_PREFIX, type PixivApiJob } from '../src/lib/pixiv-api-import';
import { importXFollowing, type ImportMode } from '../src/lib/x-api-import';
import type { PixivApiReply, PixivScope } from '../src/lib/pixiv-api-page';
import { EMPTY_STORE, mergeAccounts, parseProfile, type AccountStore } from '../src/lib/accounts';
import { ACCOUNTS_STORAGE_KEY } from '../src/lib/storage';

let stored: Record<string, unknown>;
let owner: string;
const locks = new Set<string>();
const nextPage = vi.fn<(command: string, owner: string, scope: PixivScope, offset: number) => Promise<PixivApiReply>>();
const job = () => stored[PIXIV_API_JOB_PREFIX + owner] as PixivApiJob;
const accounts = () => (stored[ACCOUNTS_STORAGE_KEY] as AccountStore).accounts;
const page = (scope: PixivScope, offset: number, length: number, total: number, start = offset): PixivApiReply => ({ kind: 'page', ownerId: owner, scope, offset, total,
  users: Array.from({ length }, (_, i) => ({ id: String(start + i + 1), name: `画师 ${start + i + 1}` })) });
const run = (signal = new AbortController().signal, mode: ImportMode = 'resume') => importPixivFollowing(42, signal, vi.fn(), mode);
beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-04T12:00:00Z'));
  owner = '10001'; locks.clear(); stored = { [ACCOUNTS_STORAGE_KEY]: structuredClone(EMPTY_STORE) };
  api.tabs.get.mockResolvedValue({ id: 42, url: 'https://www.pixiv.net/' });
  api.storage.local.get.mockImplementation(async (key: string) => ({ [key]: structuredClone(stored[key]) }));
  api.storage.local.set.mockImplementation(async data => { Object.assign(stored, structuredClone(data)); });
  api.scripting.executeScript.mockImplementation(async ({ args }) => [{ result: args[0] === 'session' ? { kind: 'session', ownerId: owner } : await nextPage(...args as [string, string, PixivScope, number]) }]);
  vi.stubGlobal('navigator', { languages: ['zh-CN'], locks: { request: async (name: string, _options: unknown, callback: (lock: object | null) => Promise<unknown>) => {
    if (locks.has(name)) return callback(null);
    locks.add(name);
    try { return await callback({}); } finally { locks.delete(name); }
  } } });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Pixiv import paging and recovery', () => {
  it('saves biographies with each page and clears obsolete text on a later scan', async () => {
    for (const bio of ['COMITIA150 参加', undefined, '']) {
      nextPage.mockResolvedValueOnce({ kind: 'page', ownerId: owner, scope: 'show', offset: 0, total: 1, users: [{ id: '99', name: '画师', ...(bio !== undefined ? { bio } : {}) }] })
        .mockResolvedValueOnce(page('hide', 0, 0, 0));
      await run(undefined, 'restart');
      expect(accounts()[0]?.bio).toBe(bio === undefined ? 'COMITIA150 参加' : bio);
    }
    expect(accounts()).toHaveLength(1);
  });
  it('reads public and private pages sequentially with no arbitrary delay and deduplicates overlap', async () => {
    const times: number[] = [];
    nextPage.mockImplementation(async (_cmd, _owner, scope, offset) => {
      expect(job()).toMatchObject({ scope, offset }); times.push(Date.now());
      await new Promise(resolve => setTimeout(resolve, 20));
      return scope === 'show' ? page(scope, offset, Math.min(100, 225 - offset), 225) : page(scope, offset, 2, 2, 224);
    });
    const result = run(); await vi.runAllTimersAsync();
    expect((await result).reason).toBe('end'); expect(accounts()).toHaveLength(226);
    expect(nextPage.mock.calls.map(args => args.slice(2))).toEqual([['show', 0], ['show', 100], ['show', 200], ['hide', 0]]);
    expect(times.slice(1).map((time, i) => time - times[i]!)).toEqual([20, 20, 20]);
    expect(job()).toMatchObject({ complete: true, incomplete: false, added: 226, pages: 4 });
  });
  it('continues short pages by 100 server slots and reports missing accounts', async () => {
    nextPage.mockResolvedValueOnce(page('show', 0, 50, 150)).mockResolvedValueOnce(page('show', 100, 50, 150)).mockResolvedValueOnce(page('hide', 0, 0, 0));
    expect((await run()).progress).toMatchObject({ count: 100, incomplete: true });
    expect(nextPage.mock.calls[1]?.[3]).toBe(100);
  });
  it('reads private follows even when public follows are empty', async () => {
    nextPage.mockResolvedValueOnce(page('show', 0, 0, 0)).mockResolvedValueOnce(page('hide', 0, 1, 1));
    expect((await run()).reason).toBe('end'); expect(accounts()).toHaveLength(1);
  });
  it('accepts both lists empty only after checking both scopes', async () => {
    nextPage.mockResolvedValueOnce(page('show', 0, 0, 0)).mockResolvedValueOnce(page('hide', 0, 0, 0));
    expect((await run()).progress).toMatchObject({ count: 0, incomplete: false });
    expect(job().complete).toBe(true); expect(nextPage).toHaveBeenCalledTimes(2);
  });
  it('saves the in-flight page on pause and resumes in the private scope', async () => {
    const stop = new AbortController();
    nextPage.mockImplementationOnce(async () => { stop.abort(); return page('show', 0, 1, 1); });
    expect((await run(stop.signal)).reason).toBe('stopped');
    expect(job()).toMatchObject({ scope: 'hide', offset: 0, complete: false });
    nextPage.mockResolvedValueOnce(page('hide', 0, 1, 1, 1));
    expect((await run(undefined, 'sync')).reason).toBe('end'); expect(accounts()).toHaveLength(2);
    expect(nextPage.mock.calls[1]?.slice(2)).toEqual(['hide', 0]);
  });
  it('does not skip a page when storage fails', async () => {
    nextPage.mockResolvedValueOnce(page('show', 0, 2, 200));
    api.storage.local.set.mockImplementation(async data => {
      if (ACCOUNTS_STORAGE_KEY in data) throw new Error('disk full');
      Object.assign(stored, structuredClone(data));
    });
    await expect(run()).rejects.toThrow('disk full');
    expect(job()).toMatchObject({ scope: 'show', offset: 0, pages: 0 }); expect(accounts()).toEqual([]);
  });
  it('preserves rate-limit waiting across pause and restart, then retries the same page', async () => {
    const stop = new AbortController(); const until = Date.now() + 2000;
    nextPage.mockResolvedValueOnce({ kind: 'rate-limit', ownerId: owner, waitUntil: until });
    await importPixivFollowing(42, stop.signal, value => { if (value.phase === 'rate-limit') stop.abort(); });
    expect(job().nextRequestAt).toBe(until);
    nextPage.mockResolvedValueOnce(page('show', 0, 0, 0)).mockResolvedValueOnce(page('hide', 0, 0, 0));
    const pending = run(undefined, 'restart');
    await vi.advanceTimersByTimeAsync(1999); expect(nextPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect((await pending).reason).toBe('end');
    expect(nextPage.mock.calls[1]?.slice(2)).toEqual(['show', 0]);
  });
  it('stops after three consecutive rate limits', async () => {
    nextPage.mockImplementation(async () => ({ kind: 'rate-limit', ownerId: owner, waitUntil: Date.now() + 1000 }));
    const pending = run(); await vi.runAllTimersAsync();
    expect((await pending).reason).toBe('rate-limit'); expect(nextPage).toHaveBeenCalledTimes(3); expect(job().offset).toBe(0);
  });
  it('stops repeated pages without advancing the saved offset', async () => {
    nextPage.mockResolvedValueOnce(page('show', 0, 2, 300)).mockResolvedValueOnce(page('show', 100, 2, 300, 0));
    expect((await run()).reason).toBe('stalled'); expect(job()).toMatchObject({ offset: 100, complete: false }); expect(accounts()).toHaveLength(2);
  });
  it('keeps owner checkpoints separate and stops if an account changes mid-run', async () => {
    const stop = new AbortController();
    nextPage.mockImplementationOnce(async () => { stop.abort(); return page('show', 0, 1, 200); });
    await run(stop.signal);
    owner = '20002'; nextPage.mockResolvedValueOnce({ kind: 'error', code: 'account-changed' });
    await expect(run()).rejects.toThrow('账号已切换');
    expect(nextPage.mock.calls[1]?.slice(2)).toEqual(['show', 0]);
    expect((stored[PIXIV_API_JOB_PREFIX + '10001'] as PixivApiJob).offset).toBe(100);
  });
  it('merges names by ID, preserves manual provenance and separates X IDs', async () => {
    const manual = parseProfile('https://www.pixiv.net/users/1', 'manual')!;
    stored[ACCOUNTS_STORAGE_KEY] = { ...EMPTY_STORE, accounts: [manual, { ...manual, key: 'x:id:1', platform: 'x' }] };
    nextPage.mockResolvedValueOnce(page('show', 0, 1, 1)).mockResolvedValueOnce(page('hide', 0, 0, 0));
    expect((await run()).progress.added).toBe(0); expect(accounts()).toHaveLength(2);
    expect(accounts()[0]).toMatchObject({ displayName: '画师 1', sources: ['manual', 'api'] });
    expect(mergeAccounts(accounts(), [manual])[0]?.displayName).toBe('画师 1');
    expect(mergeAccounts(accounts(), [{ ...manual, displayName: '新名字' }])[0]?.displayName).toBe('新名字');
  });
  it('sync refreshes a completed import and deduplicates a fresh scan', async () => {
    nextPage.mockImplementation(async (_cmd, _owner, scope, offset) => page(scope, offset, 1, 1));
    await run(); await run(); expect(nextPage).toHaveBeenCalledTimes(2);
    expect((await run(undefined, 'sync')).progress.added).toBe(0); expect(accounts()).toHaveLength(1);
    expect(nextPage).toHaveBeenCalledTimes(4);
  });
  it('shares one import lock between X and Pixiv', async () => {
    locks.add('gooz:following-import');
    await expect(run()).rejects.toThrow('另一个');
    await expect(importXFollowing(42, new AbortController().signal, vi.fn())).rejects.toThrow('另一个');
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });
});
