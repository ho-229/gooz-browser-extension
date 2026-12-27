import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ tabs: { get: vi.fn() }, scripting: { executeScript: vi.fn() }, storage: { local: { get: vi.fn(), set: vi.fn() } } }));
vi.mock('wxt/browser', () => ({ browser: api }));
import { importXFollowing, X_API_JOB_PREFIX, type XApiJob } from '../src/lib/x-api-import';
import type { XApiReply, XCommand } from '../src/lib/x-api-page';
import { EMPTY_STORE, parseProfile, type AccountStore } from '../src/lib/accounts';
import { ACCOUNTS_STORAGE_KEY } from '../src/lib/storage';

let stored: Record<string, unknown>;
let owner: string;
let locked: boolean;
const nextPage = vi.fn<(command: Extract<XCommand, { kind: 'page' }>) => Promise<XApiReply>>();
const job = () => stored[X_API_JOB_PREFIX + owner] as XApiJob;
const accounts = () => (stored[ACCOUNTS_STORAGE_KEY] as AccountStore).accounts;
const page = (start: number, length: number, nextCursor: string | null): XApiReply => ({ kind: 'page', ownerId: owner,
  users: Array.from({ length }, (_, i) => ({ id: String(start + i + 1), handle: `artist_${start + i}` })), nextCursor, waitUntil: 0 });

beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-03T12:00:00Z'));
  owner = '10001'; locked = false; stored = { [ACCOUNTS_STORAGE_KEY]: structuredClone(EMPTY_STORE) };
  api.tabs.get.mockResolvedValue({ id: 42, url: 'https://x.com/owner/following' });
  api.storage.local.get.mockImplementation(async (key: string) => ({ [key]: structuredClone(stored[key]) }));
  api.storage.local.set.mockImplementation(async data => { Object.assign(stored, structuredClone(data)); });
  api.scripting.executeScript.mockImplementation(async ({ args }) => [{ result: args[0].kind === 'session' ? { kind: 'session', ownerId: owner } : await nextPage(args[0]) }]);
  vi.stubGlobal('navigator', { languages: ['zh-CN'], locks: { request: async (_name: string, _options: unknown, callback: (lock: object | null) => Promise<unknown>) => {
    if (locked) return callback(null);
    locked = true;
    try { return await callback({}); } finally { locked = false; }
  } } });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('X API import pacing, checkpoints and identity', () => {
  it('does not retain the old metadata warning when reopening a completed import', async () => {
    const first = page(0, 1, null);
    if (first.kind !== 'page') throw Error('page');
    nextPage.mockResolvedValueOnce({ ...first, pinIssue: { code: 'metadata' } });
    await importXFollowing(42, new AbortController().signal, vi.fn());
    const reopened = await importXFollowing(42, new AbortController().signal, vi.fn());
    expect(reopened.progress.pinIssue).toBeUndefined();
    expect(nextPage).toHaveBeenCalledTimes(1);
  });
  it('preserves the pin failure through cooldown pages and reopening, clearing it on a fresh successful sync', async () => {
    const first = page(0, 2, '20');
    const second = page(2, 2, null);
    if (first.kind !== 'page' || second.kind !== 'page') throw Error('page');
    nextPage.mockResolvedValueOnce({ ...first, pinIssue: { code: 'denied', status: 403, apiCode: 220 }, pinRetryAt: Date.now() + 900000 })
      .mockResolvedValueOnce({ ...second, pinIssue: { code: 'cooldown' } });
    const result = await importXFollowing(42, new AbortController().signal, vi.fn());
    expect(result.progress.pinIssue).toEqual({ code: 'denied', status: 403, apiCode: 220 });
    expect(nextPage.mock.calls[1]?.[0].readPinned).toBe(false);
    const reopened = await importXFollowing(42, new AbortController().signal, vi.fn());
    expect(reopened.progress.pinIssue).toEqual(result.progress.pinIssue);
    expect(nextPage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(900001);
    nextPage.mockResolvedValueOnce(page(0, 4, null));
    const fresh = await importXFollowing(42, new AbortController().signal, vi.fn(), 'restart');
    expect(fresh.progress.pinIssue).toBeUndefined();
    expect(accounts()).toHaveLength(4);
  });
  it('discards only the removed REST endpoint cooldown when restarting a completed import', async () => {
    const first = page(0, 1, null);
    if (first.kind !== 'page') throw Error('page');
    nextPage.mockResolvedValueOnce({ ...first, pinIssue: { code: 'unavailable', status: 404 }, pinRetryAt: Date.now() + 900000 });
    await importXFollowing(42, new AbortController().signal, vi.fn());
    nextPage.mockResolvedValueOnce({ ...first, users: [{ id: '1', handle: 'artist', pinnedPosts: [{ id: '7', text: 'C109' }] }] });
    const result = await importXFollowing(42, new AbortController().signal, vi.fn(), 'restart');
    expect(nextPage.mock.calls[1]?.[0].readPinned).toBe(true);
    expect(result.progress.pinIssue).toBeUndefined();
    expect(accounts()[0]?.pinnedPosts).toEqual([{ id: '7', text: 'C109' }]);
  });
  it('keeps quota backoff when restarting with the new reader', async () => {
    const first = page(0, 1, null);
    if (first.kind !== 'page') throw Error('page');
    nextPage.mockResolvedValueOnce({ ...first, pinIssue: { code: 'rate-limit', status: 429 }, pinRetryAt: Date.now() + 900000 });
    await importXFollowing(42, new AbortController().signal, vi.fn());
    nextPage.mockResolvedValueOnce(first);
    await importXFollowing(42, new AbortController().signal, vi.fn(), 'restart');
    expect(nextPage.mock.calls[1]?.[0].readPinned).toBe(false);
  });
  it('saves biographies with each page and clears obsolete text on a later scan', async () => {
    for (const bio of ['C105 東A-01a', undefined, '']) {
      nextPage.mockResolvedValueOnce({ kind: 'page', ownerId: owner, users: [{ id: '99', handle: 'artist', ...(bio !== undefined ? { bio } : {}) }], nextCursor: null, waitUntil: 0 });
      await importXFollowing(42, new AbortController().signal, vi.fn(), 'restart');
      expect(accounts()[0]?.bio).toBe(bio === undefined ? 'C105 東A-01a' : bio);
    }
    expect(accounts()).toHaveLength(1);
  });
  it('adds and updates display names by stable ID without replacing stored names with missing values', async () => {
    const namedPage = (name?: string): XApiReply => ({ kind: 'page', ownerId: owner, users: [{ id: '99', handle: 'artist', ...(name ? { name } : {}) }], nextCursor: null, waitUntil: 0 });
    nextPage.mockResolvedValueOnce(namedPage('旧昵称'));
    await importXFollowing(42, new AbortController().signal, vi.fn());
    nextPage.mockResolvedValueOnce(namedPage('新昵称'));
    await importXFollowing(42, new AbortController().signal, vi.fn(), 'restart');
    nextPage.mockResolvedValueOnce(namedPage());
    await importXFollowing(42, new AbortController().signal, vi.fn(), 'restart');
    expect(accounts()).toHaveLength(1);
    expect(accounts()[0]).toMatchObject({ key: 'x:id:99', displayName: '新昵称', handle: 'artist' });
  });
  it('imports 5000 IDs without added delay, waiting for each response and checkpoint before the next page', async () => {
    const times: number[] = [];
    const started = Date.now();
    let inFlight = 0;
    api.storage.local.set.mockImplementation(async data => {
      if (ACCOUNTS_STORAGE_KEY in data) await new Promise(resolve => setTimeout(resolve, 50));
      Object.assign(stored, structuredClone(data));
    });
    nextPage.mockImplementation(async ({ cursor }) => {
      expect(++inFlight).toBe(1);
      expect(job().cursor).toBe(cursor);
      times.push(Date.now()); const offset = cursor === '-1' ? 0 : Number(cursor);
      await new Promise(resolve => setTimeout(resolve, 250));
      inFlight--;
      return page(offset, 200, offset + 200 === 5000 ? null : String(offset + 200));
    });
    const result = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync();
    expect((await result).reason).toBe('end'); expect(accounts()).toHaveLength(5000);
    expect(times).toHaveLength(25); expect(times.slice(1).map((time, i) => time - times[i]!)).toEqual(Array(24).fill(300));
    expect(Date.now() - started).toBe(7500);
    expect(job()).toMatchObject({ cursor: null, complete: true, pages: 25, nextRequestAt: 0 });
    expect((stored[ACCOUNTS_STORAGE_KEY] as AccountStore).coverage).toBe('partial');
  });
  it('saves an in-flight page on pause and resumes at its next cursor after reopening', async () => {
    const stop = new AbortController();
    nextPage.mockImplementationOnce(async () => { stop.abort(); return page(0, 100, '100'); });
    expect((await importXFollowing(42, stop.signal, vi.fn())).reason).toBe('stopped');
    expect(accounts()).toHaveLength(100); expect(job().cursor).toBe('100');
    nextPage.mockResolvedValueOnce(page(100, 1, null));
    const pausedAt = Date.now();
    const resumed = importXFollowing(42, new AbortController().signal, vi.fn(), 'sync');
    expect((await resumed).reason).toBe('end'); expect(nextPage.mock.calls[1]?.[0].cursor).toBe('100'); expect(accounts()).toHaveLength(101);
    expect(Date.now()).toBe(pausedAt);
  });
  it('persists cooldown across pause, restart and reopening and stops immediately during a wait', async () => {
    const stop = new AbortController(); const until = Date.now() + 900000;
    nextPage.mockResolvedValueOnce({ kind: 'rate-limit', ownerId: owner, waitUntil: until });
    const first = importXFollowing(42, stop.signal, value => { if (value.phase === 'rate-limit') stop.abort(); });
    expect((await first).reason).toBe('stopped'); expect(job().nextRequestAt).toBe(until);
    const stopAgain = new AbortController();
    const second = importXFollowing(42, stopAgain.signal, vi.fn(), 'restart');
    await vi.advanceTimersByTimeAsync(1000); stopAgain.abort();
    expect((await second).reason).toBe('stopped'); expect(nextPage).toHaveBeenCalledTimes(1);
    expect(job().nextRequestAt).toBe(until);
  });
  it('waits for a limit reset and then retries the same cursor', async () => {
    nextPage.mockResolvedValueOnce({ kind: 'rate-limit', ownerId: owner, waitUntil: Date.now() + 120000 }).mockResolvedValueOnce(page(0, 2, null));
    const result = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.advanceTimersByTimeAsync(119999); expect(nextPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect((await result).reason).toBe('end');
    expect(nextPage.mock.calls.map(([page]) => page.cursor)).toEqual(['-1', '-1']);
  });
  it('resumes a short server cooldown without imposing a minute-long wait', async () => {
    nextPage.mockResolvedValueOnce({ kind: 'rate-limit', ownerId: owner, waitUntil: Date.now() + 2000 }).mockResolvedValueOnce(page(0, 2, null));
    const result = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.advanceTimersByTimeAsync(1999); expect(nextPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect((await result).reason).toBe('end');
    expect(nextPage.mock.calls.map(([page]) => page.cursor)).toEqual(['-1', '-1']);
  });
  it('preserves a successful page and its exhausted-quota wait across a restart', async () => {
    const stop = new AbortController(); const until = Date.now() + 4000;
    nextPage.mockResolvedValueOnce({ ...page(0, 2, '2'), waitUntil: until } as XApiReply);
    await importXFollowing(42, stop.signal, value => { if (value.pages === 1) stop.abort(); });
    expect(job()).toMatchObject({ cursor: '2', nextRequestAt: until }); expect(accounts()).toHaveLength(2);
    nextPage.mockResolvedValueOnce(page(2, 1, null));
    const resumed = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.advanceTimersByTimeAsync(3999); expect(nextPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect((await resumed).reason).toBe('end');
    expect(nextPage.mock.calls[1]?.[0].cursor).toBe('2');
  });
  it('uses the returned cursor after short pages and reports actual page sizes', async () => {
    nextPage.mockResolvedValueOnce(page(0, 50, '50')).mockResolvedValueOnce(page(50, 7, null));
    const progress = vi.fn();
    const result = await importXFollowing(42, new AbortController().signal, progress);
    expect(result.reason).toBe('end'); expect(accounts()).toHaveLength(57);
    expect(nextPage.mock.calls.map(([page]) => page.cursor)).toEqual(['-1', '50']);
    expect(progress.mock.calls.some(([value]) => value.lastPageCount === 50)).toBe(true);
    expect(result.progress).toMatchObject({ count: 57, pages: 2, lastPageCount: 7 });
  });
  it('pauses after three consecutive rate limits rather than retrying forever', async () => {
    nextPage.mockImplementation(async () => ({ kind: 'rate-limit', ownerId: owner, waitUntil: Date.now() + 60000 }));
    const result = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync(); expect((await result).reason).toBe('rate-limit'); expect(nextPage).toHaveBeenCalledTimes(3);
    expect(job().cursor).toBe('-1'); expect(job().complete).toBe(false);
  });
  it('keeps the old cursor and accounts if committing a page fails', async () => {
    nextPage.mockResolvedValueOnce(page(0, 3, '3'));
    api.storage.local.set.mockImplementation(async data => {
      if (ACCOUNTS_STORAGE_KEY in data) throw new Error('disk full');
      Object.assign(stored, structuredClone(data));
    });
    await expect(importXFollowing(42, new AbortController().signal, vi.fn())).rejects.toThrow('disk full');
    expect(job().cursor).toBe('-1'); expect(accounts()).toEqual([]);
  });
  it('stops on authentication failure without automatic retry', async () => {
    nextPage.mockResolvedValueOnce({ kind: 'error', code: 'auth' });
    await expect(importXFollowing(42, new AbortController().signal, vi.fn())).rejects.toThrow('登录失效');
    expect(nextPage).toHaveBeenCalledTimes(1); expect(job().complete).toBe(false);
  });
  it('does not treat a repeated cursor or an empty initial result as complete', async () => {
    nextPage.mockResolvedValueOnce(page(0, 1, '1')).mockResolvedValueOnce(page(1, 1, '1'));
    const repeated = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync(); expect((await repeated).reason).toBe('stalled');
    expect(accounts()).toHaveLength(2); expect(job().complete).toBe(false);
    owner = '20002'; nextPage.mockResolvedValue(page(0, 0, null));
    expect((await importXFollowing(42, new AbortController().signal, vi.fn())).reason).toBe('empty');
    const resumed = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync(); expect((await resumed).reason).toBe('empty'); expect(job().complete).toBe(false);
  });
  it('isolates cursors by logged-in owner and preserves both checkpoints', async () => {
    const firstStop = new AbortController();
    nextPage.mockImplementationOnce(async () => { firstStop.abort(); return page(0, 2, '2'); });
    await importXFollowing(42, firstStop.signal, vi.fn());
    owner = '20002'; nextPage.mockResolvedValueOnce(page(5, 1, null));
    await importXFollowing(42, new AbortController().signal, vi.fn());
    expect(nextPage.mock.calls[1]?.[0].cursor).toBe('-1'); expect((stored[X_API_JOB_PREFIX + '10001'] as XApiJob).cursor).toBe('2');
    expect(accounts()).toHaveLength(3);
  });
  it('prevents two manager tabs from starting requests concurrently', async () => {
    locked = true;
    await expect(importXFollowing(42, new AbortController().signal, vi.fn())).rejects.toThrow('另一个');
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });
  it('upgrades old handle records to stable IDs without counting them as newly added', async () => {
    stored[ACCOUNTS_STORAGE_KEY] = { ...EMPTY_STORE, accounts: [parseProfile('https://x.com/artist_0', 'page')!] };
    nextPage.mockResolvedValueOnce(page(0, 1, null));
    const result = await importXFollowing(42, new AbortController().signal, vi.fn());
    expect(result.progress.added).toBe(0); expect(accounts()).toHaveLength(1);
    expect(accounts()[0]).toMatchObject({ key: 'x:id:1', platformUserId: '1', sources: ['page', 'api'] });
  });
  it('continues beyond 100 pages until the returned final cursor', async () => {
    nextPage.mockImplementation(async ({ cursor }) => {
      const offset = cursor === '-1' ? 0 : Number(cursor); return page(offset, 1, offset === 122 ? null : String(offset + 1));
    });
    const result = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync(); expect((await result).reason).toBe('end');
    expect(nextPage).toHaveBeenCalledTimes(123); expect(accounts()).toHaveLength(123);
    expect(job()).toMatchObject({ cursor: null, complete: true, pages: 123 });
  });
  it('stops cursor cycles and an empty middle page without claiming completion', async () => {
    nextPage.mockResolvedValueOnce(page(0, 1, '1')).mockResolvedValueOnce(page(1, 1, '2')).mockResolvedValueOnce(page(2, 1, '1'));
    const result = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync(); expect((await result).reason).toBe('stalled'); expect(job().cursor).toBe('2');
    nextPage.mockResolvedValueOnce(page(0, 0, '3'));
    const resumed = importXFollowing(42, new AbortController().signal, vi.fn());
    await vi.runAllTimersAsync(); expect((await resumed).reason).toBe('stalled'); expect(job().complete).toBe(false);
  });
  it('sync refreshes a completed import and deduplicates the new scan', async () => {
    nextPage.mockResolvedValue(page(0, 2, null));
    await importXFollowing(42, new AbortController().signal, vi.fn());
    await importXFollowing(42, new AbortController().signal, vi.fn());
    expect(nextPage).toHaveBeenCalledTimes(1);
    const result = importXFollowing(42, new AbortController().signal, vi.fn(), 'sync');
    await vi.runAllTimersAsync(); expect((await result).reason).toBe('end');
    expect(nextPage).toHaveBeenCalledTimes(2); expect(accounts()).toHaveLength(2); expect(job().added).toBe(0);
  });
});
