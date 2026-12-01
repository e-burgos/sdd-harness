import { describe, it, expect, beforeAll } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Json = any;
type Range = { from: number; to: number };
type Lib = {
  formatId(kind: string, number: number): string;
  numberOfId(kind: string, id: string): number | null;
  usedNumbers(doc: Json, kind: string, app: string, exceptSpec?: string | null): Set<number>;
  consumedNumbers(docs: Json[], kind: string): Set<number>;
  widenRange(held: Range, count: number, taken: Set<number>, max?: number): { range: Range; added: Range } | null;
  reservedNumbers(reservations: Json[], kind: string, app: string): Set<number>;
  firstFreeRange(taken: Set<number>, count: number, max?: number): Range | null;
  describeRange(kind: string, range: Range): string;
  migrationPrefixOf(name: string): string | null;
  nextMigrationPrefix(existing: string[], reserved: string[], now?: Date): string;
  appName(key: string): string;
  sameApp(a: string, b: string): boolean;
  upsertReservation(reservations: Json[], spec: string, app: string, createdAt: string, parts: Json): Json[];
  overlapProblems(reservations: Json[], statusBySpec: Map<string, string>): string[];
  closedReservations(reservations: Json[], statusBySpec: Map<string, string>): Json[];
  usageProblems(input: Json): { spec: string; problems: string[] }[];
};

let lib: Lib;

beforeAll(async () => {
  const file = resolve(__dirname, '../../../templates/sdd/scripts/lib/reservations.mjs');
  lib = (await import(pathToFileURL(file).href)) as Lib;
});

const range = (from: number, to: number) => ({ from, to });
const taken = (...numbers: number[]) => new Set(numbers);

describe('ids per app', () => {
  it('formats with 3 digits up to 999 and 4 digits from 1000', () => {
    expect(lib.formatId('ep', 7)).toBe('EP-007');
    expect(lib.formatId('ep', 999)).toBe('EP-999');
    expect(lib.formatId('comp', 1000)).toBe('COMP-1000');
    expect(lib.numberOfId('ep', 'EP-1042')).toBe(1042);
    expect(lib.numberOfId('ep', 'COMP-001')).toBeNull();
  });

  it('matches a bare app-key with apps/<key> only: libs/x and apps/x are different apps', () => {
    expect(lib.appName('apps/demo-api')).toBe('demo-api');
    expect(lib.sameApp('apps/demo-api', 'demo-api')).toBe(true);
    expect(lib.sameApp('libs/shared', 'apps/shared')).toBe(false);
    expect(lib.sameApp('shared', 'libs/shared')).toBe(false);
    expect(lib.sameApp('libs/shared', 'libs/shared')).toBe(true);
    expect(lib.sameApp('demo-api', 'other-api')).toBe(false);
  });

  it('can leave out the ids of one spec and collects the ids referenced by consumes in every registry', () => {
    const api = { 'apps/demo-api': { endpoints: [{ id: 'EP-001', spec: 'sdd/specs/spec-a-001-x' }, { id: 'EP-002', spec: 'sdd/specs/spec-b-002-y' }] } };
    expect([...lib.usedNumbers(api, 'ep', 'demo-api', 'spec-a-001-x')]).toEqual([2]);
    const components = { web: { components: [{ id: 'COMP-001', consumes: ['EP-002', 'EP-007'] }, { id: 'COMP-002' }] }, $schema: 'x' };
    expect([...lib.consumedNumbers([api, components, null], 'ep')].sort((a, b) => a - b)).toEqual([2, 7]);
    expect([...lib.consumedNumbers([components], 'comp')]).toEqual([]);
  });

  it('collects used numbers only for the app asked, ignoring metadata keys', () => {
    const api = {
      $schema: 'x',
      _comment: 'x',
      'apps/demo-api': { endpoints: [{ id: 'EP-001' }, { id: 'EP-003' }, { id: 'EP-1001' }] },
      other: { endpoints: [{ id: 'EP-002' }] },
    };
    expect([...lib.usedNumbers(api, 'ep', 'demo-api')].sort((a, b) => a - b)).toEqual([1, 3, 1001]);
    expect([...lib.usedNumbers(null, 'ep', 'demo-api')]).toEqual([]);
  });
});

describe('firstFreeRange', () => {
  it('starts at 1 on an empty registry', () => {
    expect(lib.firstFreeRange(taken(), 3)).toEqual(range(1, 3));
  });

  it('fills gaps first-fit and skips holes that are too small', () => {
    expect(lib.firstFreeRange(taken(1, 2, 5), 2)).toEqual(range(3, 4));
    expect(lib.firstFreeRange(taken(1, 2, 5), 3)).toEqual(range(6, 8));
    expect(lib.firstFreeRange(taken(2), 1)).toEqual(range(1, 1));
  });

  it('crosses from 3 to 4 digits after 999', () => {
    const upTo999 = new Set(Array.from({ length: 999 }, (_, i) => i + 1));
    const found = lib.firstFreeRange(upTo999, 2);
    expect(found).toEqual(range(1000, 1001));
    expect(lib.describeRange('ep', found as Range)).toBe('EP-1000..EP-1001');
  });

  it('returns null once 9999 is exhausted or the request is invalid', () => {
    const everything = new Set(Array.from({ length: 9999 }, (_, i) => i + 1));
    expect(lib.firstFreeRange(everything, 1)).toBeNull();
    expect(lib.firstFreeRange(new Set(Array.from({ length: 9998 }, (_, i) => i + 1)), 2)).toBeNull();
    expect(lib.firstFreeRange(new Set(Array.from({ length: 9998 }, (_, i) => i + 1)), 1)).toEqual(range(9999, 9999));
    expect(lib.firstFreeRange(taken(), 0)).toBeNull();
  });

  it('counts other specs reservations as taken', () => {
    const reservations = [
      { spec: 'spec-a-001-x', app: 'apps/demo-api', ep: range(1, 4) },
      { spec: 'spec-b-002-y', app: 'apps/other', ep: range(5, 9) },
    ];
    const reserved = lib.reservedNumbers(reservations, 'ep', 'demo-api');
    expect([...reserved]).toEqual([1, 2, 3, 4]);
    expect(lib.firstFreeRange(reserved, 2)).toEqual(range(5, 6));
  });
});

describe('widenRange', () => {
  it('grows a held range right after it, else right before it, else gives up', () => {
    expect(lib.widenRange(range(3, 4), 2, taken(1, 2))).toEqual({ range: range(3, 6), added: range(5, 6) });
    expect(lib.widenRange(range(3, 4), 2, taken(5))).toEqual({ range: range(1, 4), added: range(1, 2) });
    expect(lib.widenRange(range(3, 4), 2, taken(2, 6))).toBeNull();
    expect(lib.widenRange(range(9998, 9999), 1, taken(9997))).toBeNull();
    expect(lib.widenRange(range(3, 4), 0, taken())).toBeNull();
  });
});

describe('migration prefixes', () => {
  it('reads the leading digits of a file or folder name, Flyway versions included, and skips docs', () => {
    expect(lib.migrationPrefixOf('0042_add_orders.sql')).toBe('0042');
    expect(lib.migrationPrefixOf('20240101120000_init')).toBe('20240101120000');
    expect(lib.migrationPrefixOf('V7__orders.sql')).toBe('7');
    expect(lib.migrationPrefixOf('V12_1__fix.sql')).toBe('12');
    expect(lib.migrationPrefixOf('R__views.sql')).toBeNull();
    expect(lib.migrationPrefixOf('2023-guide.md')).toBeNull();
    expect(lib.migrationPrefixOf('2023.txt')).toBeNull();
    expect(lib.migrationPrefixOf('.gitkeep')).toBeNull();
    expect(lib.migrationPrefixOf('README.md')).toBeNull();
  });

  it('continues a sequence with the same width, counting reserved prefixes', () => {
    expect(lib.nextMigrationPrefix(['0001', '0042'], [])).toBe('0043');
    expect(lib.nextMigrationPrefix(['0001', '0042'], ['0044'])).toBe('0045');
    expect(lib.nextMigrationPrefix(['009'], [])).toBe('010');
    expect(lib.nextMigrationPrefix([], [])).toBe('001');
  });

  it('uses the current timestamp when the existing ones are timestamps and it is later', () => {
    const now = new Date(Date.UTC(2026, 11, 1, 10, 30, 5));
    expect(lib.nextMigrationPrefix(['20240101120000'], [], now)).toBe('20261201103005');
    expect(lib.nextMigrationPrefix(['20301231235959'], [], now)).toBe('20301231235960');
  });
});

describe('reservations and the validator rule', () => {
  const statusBySpec = new Map([
    ['spec-a-001-orders', 'in-progress'],
    ['spec-b-002-billing', 'draft'],
    ['spec-c-003-old', 'completed'],
  ]);
  const specByFolder = new Map([
    ['sdd/specs/spec-a-001-orders', 'spec-a-001-orders'],
    ['sdd/specs/spec-b-002-billing', 'spec-b-002-billing'],
    ['sdd/specs/spec-c-003-old', 'spec-c-003-old'],
  ]);
  const reservations = [
    { spec: 'spec-a-001-orders', app: 'apps/demo-api', created_at: '2026-12-01', ep: range(1, 3) },
    { spec: 'spec-b-002-billing', app: 'demo-api', created_at: '2026-12-01', ep: range(4, 6), migration: '0043' },
    { spec: 'spec-c-003-old', app: 'apps/demo-api', created_at: '2026-11-01', ep: range(7, 9) },
  ];
  const item = (id: string, folder: string, app = 'apps/demo-api') => ({
    kind: 'ep',
    app,
    id,
    number: Number(id.slice(3)),
    spec: `sdd/specs/${folder}`,
  });

  it('upserts one reservation per spec and app, merging kinds', () => {
    const first = lib.upsertReservation([], 'spec-a-001-orders', 'apps/demo-api', '2026-12-01', { ep: range(1, 2) });
    const second = lib.upsertReservation(first, 'spec-a-001-orders', 'demo-api', '2026-12-02', { comp: range(1, 1) });
    expect(second).toEqual([{ spec: 'spec-a-001-orders', app: 'apps/demo-api', created_at: '2026-12-01', ep: range(1, 2), comp: range(1, 1) }]);
  });

  it('accepts ids inside the own reservation and the ones the spec held before reserving, flags the ones inside another open spec', () => {
    const ok = lib.usageProblems({ reservations, statusBySpec, specByFolder, items: [item('EP-001', 'spec-a-001-orders'), item('EP-005', 'spec-b-002-billing')] });
    expect(ok).toEqual([]);
    const owned = lib.usageProblems({ reservations, statusBySpec, specByFolder, items: [item('EP-010', 'spec-a-001-orders')] });
    expect(owned).toEqual([]);
    const foreign = lib.usageProblems({ reservations, statusBySpec, specByFolder, items: [item('EP-004', 'spec-a-001-orders')] });
    expect(foreign[0].spec).toBe('spec-a-001-orders');
    expect(foreign[0].problems[0]).toContain('reserved for spec-b-002-billing');
  });

  it('flags a spec without reservation that uses an id reserved for another open spec', () => {
    const none = [{ spec: 'spec-b-002-billing', app: 'demo-api', created_at: '2026-12-01', ep: range(4, 6) }];
    const found = lib.usageProblems({ reservations: none, statusBySpec, specByFolder, items: [item('EP-004', 'spec-a-001-orders')] });
    expect(found[0].problems[0]).toContain('reserved for spec-b-002-billing');
  });

  it('ignores reservations of closed specs and items of closed or unknown specs, and other apps', () => {
    const clean = lib.usageProblems({
      reservations,
      statusBySpec,
      specByFolder,
      items: [item('EP-002', 'spec-a-001-orders'), item('EP-008', 'spec-c-003-old'), item('EP-002', 'spec-zzz', 'apps/demo-api'), item('EP-005', 'spec-a-001-orders', 'apps/other')],
    });
    expect(clean).toEqual([]);
  });

  it('groups the problems of one spec in a single entry', () => {
    const found = lib.usageProblems({ reservations, statusBySpec, specByFolder, items: [item('EP-004', 'spec-a-001-orders'), item('EP-005', 'spec-a-001-orders')] });
    expect(found).toHaveLength(1);
    expect(found[0].problems).toHaveLength(2);
  });

  it('detects overlapping reservations between open specs and lists the closed ones', () => {
    const overlapping = [
      { spec: 'spec-a-001-orders', app: 'apps/demo-api', created_at: '2026-12-01', ep: range(1, 5), migration: '0043' },
      { spec: 'spec-b-002-billing', app: 'demo-api', created_at: '2026-12-01', ep: range(5, 6), migration: '0043' },
      { spec: 'spec-c-003-old', app: 'demo-api', created_at: '2026-12-01', ep: range(1, 9) },
    ];
    const problems = lib.overlapProblems(overlapping, statusBySpec);
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('migration prefix 0043');
    expect(lib.closedReservations(overlapping, statusBySpec).map((r) => r.spec)).toEqual(['spec-c-003-old']);
    const otherApps = [
      { spec: 'spec-a-001-orders', app: 'apps/demo-api', created_at: '2026-12-01', migration: '001' },
      { spec: 'spec-b-002-billing', app: 'apps/worker', created_at: '2026-12-01', migration: '001' },
    ];
    expect(lib.overlapProblems(otherApps, statusBySpec)).toEqual([]);
    expect(lib.closedReservations([{ spec: 'spec-ghost-009-x' }], statusBySpec)).toHaveLength(1);
  });
});
