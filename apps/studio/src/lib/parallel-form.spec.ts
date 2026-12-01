import { describe, expect, it } from 'vitest';
import { closeRequestOf, emptyCloseForm, emptyOpenForm, formatRange, invalidFiles, openRequestOf, parseWorkers, reservationParts, reservationsOfSpec, splitFiles } from './parallel-form';

describe('splitFiles', () => {
  it('splits by line and comma, trims and removes duplicates', () => {
    expect(splitFiles(' a.ts\nb.ts, a.ts ,\n\n c/d.ts ')).toEqual(['a.ts', 'b.ts', 'c/d.ts']);
    expect(splitFiles('')).toEqual([]);
  });
  it('flags absolute and escaping paths', () => {
    expect(invalidFiles(['ok/a.ts', '../x', '/etc/passwd', 'a/../b', 'a\\b'])).toEqual(['../x', '/etc/passwd', 'a/../b', 'a\\b']);
  });
});

describe('openRequestOf', () => {
  it('maps the repo choice to a null spec and drops an empty description', () => {
    const parsed = openRequestOf({ ...emptyOpenForm(), title: 'Roto' });
    expect(parsed.success && parsed.data).toEqual({ spec: null, title: 'Roto', type: 'BUGFIX', severity: 'medium' });
  });
  it('keeps the spec and the description', () => {
    const parsed = openRequestOf({ ...emptyOpenForm(), spec: 'spec-a-001-x', title: 'Roto', description: ' d ' });
    expect(parsed.success && parsed.data).toMatchObject({ spec: 'spec-a-001-x', description: 'd' });
  });
  it('includes a valid author and rejects an invalid one', () => {
    expect(openRequestOf({ ...emptyOpenForm(), title: 'x', author: ' E-Burgos ' }).success).toBe(true);
    expect(openRequestOf({ ...emptyOpenForm(), title: 'x', author: 'bad user' }).success).toBe(false);
  });
  it('rejects an empty title and one that starts with a dash', () => {
    expect(openRequestOf(emptyOpenForm()).success).toBe(false);
    expect(openRequestOf({ ...emptyOpenForm(), title: '-x' }).success).toBe(false);
  });
});

describe('closeRequestOf', () => {
  const form = { ...emptyCloseForm(), files: 'a.ts', tokens: '10' };
  it('builds a request with the total tokens and optional flags', () => {
    const parsed = closeRequestOf('FIX-a-001', { ...form, approx: true, test: ' t.spec ' });
    expect(parsed.success && parsed.data).toMatchObject({ fix: 'FIX-a-001', files: ['a.ts'], tokens: 10, approx: true, test: 't.spec', model: 'sonnet', effort: 'medium', agent: 'orchestrator' });
  });
  it('rejects empty files and a non numeric or zero token count', () => {
    expect(closeRequestOf('FIX-a-001', { ...form, files: '' }).success).toBe(false);
    expect(closeRequestOf('FIX-a-001', { ...form, tokens: 'x' }).success).toBe(false);
    expect(closeRequestOf('FIX-a-001', { ...form, tokens: '0' }).success).toBe(false);
  });
});

describe('reservations', () => {
  const reservation = { spec: 's', app: 'a', created_at: 'x', ep: { from: 1, to: 3 }, comp: { from: 5, to: 5 }, migration: '002' };
  it('formats ranges and parts', () => {
    expect(formatRange('EP', { from: 2, to: 2 })).toBe('EP-002');
    expect(formatRange('EP', { from: 1, to: 10 })).toBe('EP-001–EP-010');
    expect(formatRange('COMP', { from: 998, to: 1001 })).toBe('COMP-998–COMP-1001');
    expect(formatRange('COMP', { from: 999, to: 999 })).toBe('COMP-999');
    expect(reservationParts(reservation)).toEqual([
      { kind: 'ep', value: 'EP-001–EP-003' },
      { kind: 'comp', value: 'COMP-005' },
      { kind: 'migration', value: '002' },
    ]);
    expect(reservationParts({ spec: 's', app: 'a', created_at: 'x' })).toEqual([]);
  });
  it('filters by spec', () => {
    expect(reservationsOfSpec([reservation, { ...reservation, spec: 'o' }], 's')).toEqual([reservation]);
  });
});

describe('parseWorkers', () => {
  it('returns null when empty, the integer when valid and invalid otherwise', () => {
    expect(parseWorkers('  ')).toBeNull();
    expect(parseWorkers('2')).toBe(2);
    expect(parseWorkers('64')).toBe(64);
    for (const bad of ['0', '65', '1.5', 'x', '-1']) expect(parseWorkers(bad)).toBe('invalid');
  });
});
