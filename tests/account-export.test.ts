import { expect, it } from 'vitest';
import fixture from './fixtures/accounts-v1.json';
import { accountExport, accountPayload } from '../src/lib/account-export';
import type { AccountStore } from '../src/lib/accounts';
import { avatarUrl } from '../src/lib/avatar';

it('sends the same complete account fields through file and phone envelopes', () => {
  const store = fixture as AccountStore;
  const json = JSON.parse(accountExport(store, '2026-11-12T00:00:00Z'));
  expect(json.accounts).toEqual(accountPayload(store).accounts);
  expect(json.accounts).toEqual(fixture.accounts);
  expect(json.accounts[0].platformUserId).toBe('9007199254740993');
  expect(json.accounts[0].bio).toContain('\n');
  expect(json.accounts[1].bio).toBe('');
  expect('bio' in json.accounts[2]).toBe(false);
});

it('keeps old local annotations out of both exports', () => {
  const accounts = fixture.accounts.map(account => ({ ...account, eventEdits: { C109: {} }, localOnly: true }));
  const store = { ...fixture, accounts } as AccountStore;
  expect(JSON.parse(accountExport(store)).accounts).toEqual(fixture.accounts);
  expect(accountPayload(store).accounts).toEqual(fixture.accounts);
});

it('does not relabel an unsupported input as a version 1 file', () => {
  const store: AccountStore = JSON.parse(JSON.stringify({ ...fixture, schemaVersion: 2 }));
  expect(accountPayload(store).schemaVersion).toBe(2);
});

it('renders only supported image sources while keeping missing-avatar records usable', () => {
  expect(avatarUrl(fixture.accounts[0]!.avatarUrl, 'x')).toBe(fixture.accounts[0]!.avatarUrl);
  expect(avatarUrl(fixture.accounts[1]!.avatarUrl, 'pixiv')).toBe(fixture.accounts[1]!.avatarUrl);
  for (const value of [undefined, '', 'javascript:alert(1)', 'https://pbs.twimg.com.evil.test/profile_images/a.jpg',
    'https://pbs.twimg.com/profile_images/a.jpg#fragment', 'https://pbs.twimg.com/media/a.jpg']) {
    expect(avatarUrl(value, 'x')).toBeNull();
  }
  expect(avatarUrl(fixture.accounts[1]!.avatarUrl, 'x')).toBeNull();
});
