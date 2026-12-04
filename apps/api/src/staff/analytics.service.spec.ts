import { describe, expect, it } from 'vitest';
import { analyticsFilters } from './analytics.service.js';

describe('analytics calendar filter validation', () => {
  it('accepts leap days and exactly 90 inclusive calendar dates', () => {
    expect(analyticsFilters({ from: '2024-02-29', to: '2024-02-29' })).toEqual({
      from: '2024-02-29',
      to: '2024-02-29',
      queue: null,
    });
    expect(
      analyticsFilters({
        from: '2026-01-01',
        to: '2026-03-31',
        queue: 'library-help',
      }).queue,
    ).toBe('library-help');
  });
  for (const query of [
    {},
    { from: '0000-01-01', to: '0000-01-01' },
    { from: ['2026-01-01'], to: '2026-01-01' },
    { from: '2026-02-29', to: '2026-03-01' },
    { from: '2026-04-31', to: '2026-05-01' },
    { from: '2026-1-01', to: '2026-01-02' },
    { from: '2026-01-01T00:00:00Z', to: '2026-01-01' },
    { from: '2026-01-02', to: '2026-01-01' },
    { from: '2026-01-01', to: '2026-04-01' },
    { from: '2026-01-01', to: '2026-01-01', queue: '' },
    { from: '2026-01-01', to: '2026-01-01', queue: "x' OR 1=1" },
    { from: '2026-01-01', to: '2026-01-01', queue: ['a', 'b'] },
    { from: '2026-01-01', to: '2026-01-01', ignored: 'filter' },
  ])
    it(`rejects invalid filters ${JSON.stringify(query)}`, () => {
      expect(() => analyticsFilters(query)).toThrow();
    });
});
