import { describe, it, expect } from 'vitest';
import { mergeEventEdits, type EventEdits } from '../src/lib/event-edits';
import { mergeAccounts, parseProfile } from '../src/lib/accounts';
import { accountPayload } from '../src/lib/account-export';

describe('portable event annotations', () => {
  const edit: EventEdits = { C109: { locations: { updatedAt: '2026-11-16T12:00:00Z', value: [{ day: 1, address: '西あ31ab' }, { day: 3, address: '西さ18a' }] }, priorities: { '1': { updatedAt: '2026-11-16T12:00:00Z', value: 'MUST' } } } };
  it('survives profile refresh, stable ID promotion and export to phone', () => {
    const account = { ...parseProfile('https://x.com/artist', 'manual')!, eventEdits: edit };
    const refresh = { ...account, key: 'x:id:123', platformUserId: '123', eventEdits: undefined };
    const accounts = mergeAccounts([account], [refresh]);
    expect(accounts).toHaveLength(1);
    expect(accountPayload({ schemaVersion: 1, coverage: 'partial', accounts }).accounts[0]).not.toHaveProperty('eventEdits');
    expect(mergeAccounts([refresh], [account])[0]?.eventEdits).toEqual(edit);
  });
  it('merges independent days and retains explicit reset markers', () => {
    const next = mergeEventEdits(edit, { C109: { locations: { updatedAt: '2026-11-17T12:00:00Z', value: null }, priorities: { '3': { updatedAt: '2026-11-17T12:00:00Z', value: 'OPTIONAL' } } } });
    expect(next.C109?.locations?.value).toBeNull();
    expect(next.C109?.priorities?.['1']?.value).toBe('MUST');
    expect(next.C109?.priorities?.['3']?.value).toBe('OPTIONAL');
    expect(mergeEventEdits(next, edit)).toEqual(next);
  });
  it('keeps one edition decision independent from all daily addresses and priorities', () => {
    const confirmed: EventEdits = { C109: { edition: { updatedAt: '2026-11-16T12:00:00Z', value: 'CONFIRMED' } } };
    const excluded: EventEdits = { C109: { edition: { updatedAt: '2026-11-17T12:00:00Z', value: 'EXCLUDED' } } };
    const next = mergeEventEdits(mergeEventEdits(edit, confirmed), excluded);
    expect(next.C109?.edition?.value).toBe('EXCLUDED');
    expect(next.C109?.locations).toEqual(edit.C109?.locations);
    expect(mergeEventEdits(next, confirmed)).toEqual(next);
    const reset = mergeEventEdits(next, { C109: { edition: { updatedAt: '2026-11-18T12:00:00Z', value: null } } });
    expect(reset.C109?.edition?.value).toBeNull();
    expect(reset.C109?.locations).toEqual(edit.C109?.locations);
  });
  it('compares instants when Android exports timestamps without fractional seconds', () => {
    const first = { C109: { priorities: { '1': { updatedAt: '2026-11-16T12:00:00Z', value: 'MUST' as const } } } };
    const next = { C109: { priorities: { '1': { updatedAt: '2026-11-16T12:00:00.123Z', value: 'OPTIONAL' as const } } } };
    expect(mergeEventEdits(first, next).C109?.priorities?.['1']?.value).toBe('OPTIONAL');
  });
});
