import { describe, expect, it } from 'vitest';
import { formatFixDate } from './fix-date';

describe('formatFixDate', () => {
  it('shows a date without time as that calendar day in any timezone', () => {
    const utc = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date('2026-12-01'));
    expect(formatFixDate('2026-12-01', 'en')).toBe(utc);
    expect(formatFixDate('2026-12-01', 'en')).toContain('Dec 1');
  });
  it('keeps the local rendering for a date with time', () => {
    const local = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date('2026-12-01T10:00:00Z'));
    expect(formatFixDate('2026-12-01T10:00:00Z', 'en')).toBe(local);
  });
  it('returns null for empty and the raw text for an unparseable value', () => {
    expect(formatFixDate(null, 'es')).toBeNull();
    expect(formatFixDate('nope', 'es')).toBe('nope');
  });
});
