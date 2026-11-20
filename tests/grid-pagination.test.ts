import { describe, expect, it } from 'vitest';
import { accountPage, gridPageSize } from '../src/lib/grid-pagination';

describe('viewport pagination', () => {
  it.each([[1368, 640, 25], [952, 500, 12], [272, 240, 2], [180, 104, 1]])('fits complete cards into %s × %s', (width, height, expected) => {
    expect(gridPageSize(width, height)).toBe(expected);
  });
  it('does not allocate a row that is one pixel too tall', () => {
    expect(gridPageSize(240, 216)).toBe(2);
    expect(gridPageSize(240, 215)).toBe(1);
  });
  it('keeps the previously visible anchor on screen after a resize', () => {
    const next = accountPage(225, 96, 18);
    expect(next.offset).toBeLessThanOrEqual(96);
    expect(next.end).toBeGreaterThan(96);
  });
  it('reaches every account exactly once when paging forward', () => {
    const seen: number[] = [];
    for (let anchor = 0; anchor < 225; anchor += 48) {
      const { offset, end } = accountPage(225, anchor, 48);
      seen.push(...Array.from({ length: end - offset }, (_, i) => offset + i));
    }
    expect(seen).toEqual(Array.from({ length: 225 }, (_, i) => i));
  });
  it('clamps the last page after removal and handles no results', () => {
    expect(accountPage(48, 48, 48)).toEqual({ page: 0, pages: 1, offset: 0, end: 48 });
    expect(accountPage(0, 96, 48)).toEqual({ page: 0, pages: 1, offset: 0, end: 0 });
  });
});
