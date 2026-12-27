import { describe, expect, it } from 'vitest';
import { isXPage, mergeAccounts, parseProfile, parseProfileLines, type FollowedAccount } from '../src/lib/accounts';

describe('account identity', () => {
  it('keeps current names, bios, handles and profile URLs when an older record arrives later', () => {
    const base = parseProfile('https://x.com/old_name', 'api', '2026-01-01T00:00:00Z')!;
    const old = { ...base, key: 'x:id:99', platformUserId: '99', displayName: 'Old name', bio: 'C108' };
    const fresh = { ...old, handle: 'new_name', profileUrl: 'https://x.com/new_name',
      displayName: 'New name', bio: '', lastSeenAt: '2026-11-12T00:00:00Z' };
    expect(mergeAccounts([fresh], [old])[0]).toEqual(fresh);
  });
  it('fills absent fields from an older record without replacing the latest explicit empty bio', () => {
    const old = { ...parseProfile('https://www.pixiv.net/users/42', 'api', '2026-01-01T00:00:00Z')!, displayName: '画师', bio: 'C108' };
    const fresh = { ...old, displayName: null, bio: '', lastSeenAt: '2026-11-12T00:00:00Z' };
    expect(mergeAccounts([fresh], [old])[0]).toMatchObject({ displayName: '画师', bio: '', lastSeenAt: fresh.lastSeenAt });
  });
  it('accepts the stable X links used by Android and bounds Pixiv IDs to the shared format', () => {
    expect(parseProfile('https://x.com/i/user/9007199254740993', 'manual')).toMatchObject({ key: 'x:id:9007199254740993', handle: null });
    expect(parseProfile(`https://www.pixiv.net/users/${'1'.repeat(26)}`, 'manual')).toBeNull();
  });
  it('preserves unfetched biographies but replaces changed or explicitly cleared biographies', () => {
    const old = { ...parseProfile('https://www.pixiv.net/users/42', 'api')!, bio: 'C105 参加' };
    const manual = parseProfile(old.profileUrl, 'manual')!;
    expect(mergeAccounts([old], [manual])[0]?.bio).toBe('C105 参加');
    expect(mergeAccounts([old], [{ ...manual, bio: null }])[0]?.bio).toBe('C105 参加');
    expect(mergeAccounts([old], [{ ...manual, bio: '次回未定' }])[0]?.bio).toBe('次回未定');
    expect(mergeAccounts([old], [{ ...manual, bio: '' }])[0]?.bio).toBe('');
  });
  it('normalizes Twitter aliases and handle case without claiming a stable ID', () => {
    const account = parseProfile('https://twitter.com/Some_Artist/?ref=profile', 'manual');
    expect(account).toMatchObject({ key: 'x:handle:some_artist', profileUrl: 'https://x.com/some_artist', platformUserId: null });
  });
  it('extracts stable Pixiv IDs from localized profile URLs', () => {
    expect(parseProfile('https://www.pixiv.net/en/users/12345?foo=bar', 'manual')).toMatchObject({ key: 'pixiv:id:12345', platformUserId: '12345' });
  });
  it.each(['https://x.com/home', 'https://x.com/a/status/123', 'https://x.com.evil.test/a', 'https://www.pixiv.net/artworks/123', 'javascript:alert(1)', 'https://user:pass@x.com/a', 'https://www.pixiv.net/users/0'])('rejects non-profile or misleading URL %s', input => {
    expect(parseProfile(input, 'manual')).toBeNull();
  });
  it('keeps first-seen time and provenance when repeated pages contain the same account', () => {
    const first = parseProfile('https://x.com/Artist', 'manual', '2026-11-01T00:00:00Z')!;
    const next = parseProfile('https://twitter.com/artist', 'page', '2026-11-02T00:00:00Z')!;
    expect(mergeAccounts([first], [next])).toEqual([{ ...first, lastSeenAt: next.lastSeenAt, sources: ['manual', 'page'] }]);
  });
  it('retains invalid input for user correction instead of silently dropping it', () => {
    const result = parseProfileLines('https://x.com/artist\ninvalid\n\nhttps://www.pixiv.net/users/42');
    expect(result.accounts).toHaveLength(2);
    expect(result.rejected).toEqual(['invalid']);
  });
});

describe('X stable IDs from the API', () => {
  const stable = (id: string, handle: string): FollowedAccount => ({ ...parseProfile(`https://x.com/${handle}`, 'api')!, key: `x:id:${id}`, platformUserId: id });
  it('upgrades a provisional handle and keeps its first seen time and provenance', () => {
    const old = parseProfile('https://x.com/artist', 'manual', '2026-01-01T00:00:00Z')!;
    const result = mergeAccounts([old], [stable('123', 'artist')]);
    expect(result).toHaveLength(1); expect(result[0]).toMatchObject({ key: 'x:id:123', firstSeenAt: old.firstSeenAt, sources: ['manual', 'api'] });
  });
  it('updates a renamed stable account without duplicating it', () => {
    const result = mergeAccounts([stable('123', 'old_name')], [stable('123', 'new_name')]);
    expect(result).toHaveLength(1); expect(result[0]).toMatchObject({ handle: 'new_name', profileUrl: 'https://x.com/new_name' });
  });
  it('does not merge two known different IDs that reused the same handle', () => {
    expect(mergeAccounts([stable('123', 'artist')], [stable('456', 'artist')])).toHaveLength(2);
  });
  it('leaves a saved link alone when multiple IDs claim the handle in either order', () => {
    const link = parseProfile('https://x.com/artist', 'manual')!;
    const rows = [stable('123', 'artist'), stable('456', 'artist')];
    expect(mergeAccounts([link], rows)).toEqual([link, ...rows]);
    expect(mergeAccounts([link], rows.reverse())).toEqual([link, ...rows]);
  });
  it('resolves the owner after a rename even if the link appeared first', () => {
    const link = parseProfile('https://x.com/artist', 'manual')!;
    const rows = mergeAccounts([stable('123', 'artist')], [link, stable('456', 'artist'), stable('123', 'other')]);
    expect(rows).toMatchObject([
      { key: 'x:id:123', handle: 'other', sources: ['api'] },
      { key: 'x:id:456', handle: 'artist', sources: ['api', 'manual'] },
    ]);
  });
  it('does not downgrade an ID or duplicate it when DOM/manual import sees the same handle', () => {
    const result = mergeAccounts([stable('123', 'artist')], [parseProfile('https://x.com/artist', 'page')!]);
    expect(result).toHaveLength(1); expect(result[0]).toMatchObject({ key: 'x:id:123', platformUserId: '123', sources: ['api', 'page'] });
  });
});

describe('API source scope', () => {
  it.each(['https://x.com/artist/following', 'https://twitter.com/home', 'https://x.com/artist/followers', 'https://x.com/home', 'https://x.com/artist/status/123'])('accepts X page %s', url => {
    expect(isXPage(url)).toBe(true);
  });
  it.each(['http://x.com/home', 'https://x.com:8443/home', 'https://www.pixiv.net/users/42', 'https://www.pixiv.net/en/users/42/following?p=2', 'https://x.com.evil.test/artist/following'])('refuses unrelated page %s', url => {
    expect(isXPage(url)).toBe(false);
  });
});


it('preserves avatars on old-format imports and accepts newer images', () => {
  const old = { ...parseProfile('https://x.com/artist', 'manual', '2026-01-01T00:00:00Z')!, avatarUrl: 'https://pbs.twimg.com/profile_images/1/a.jpg' };
  const manual = parseProfile('https://x.com/artist', 'manual', '2026-02-01T00:00:00Z')!;
  expect(mergeAccounts([old], [manual])[0]?.avatarUrl).toBe(old.avatarUrl);
  const fresh = { ...manual, avatarUrl: 'https://pbs.twimg.com/profile_images/2/a.jpg' };
  expect(mergeAccounts([old], [fresh])[0]?.avatarUrl).toBe(fresh.avatarUrl);
  expect(mergeAccounts([fresh], [old])[0]?.avatarUrl).toBe(fresh.avatarUrl);
});
