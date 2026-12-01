import { describe, expect, it } from 'vitest';
import { ClientCommand, KitFixResult, KitMergeDrivers, KitRegistryFormat, KitReservations, WorkspaceSnapshot } from './index';

const base = { kind: 'command', id: 'c1' } as const;
const open = { ...base, cmd: 'kit.fix.open', spec: 'spec-e-burgos-034-studio-parallel-kit', title: 'Broken gate', type: 'BUGFIX', severity: 'high' };
const close = {
  ...base,
  cmd: 'kit.fix.close',
  fix: 'FIX-e-burgos-034-001',
  files: ['apps/studio/src/a.ts'],
  tokens: 1200,
  model: 'sonnet',
  effort: 'medium',
  agent: 'implementor-front',
};

describe('kit.fix.open', () => {
  it('parses a spec fix and a repo fix', () => {
    expect(ClientCommand.parse(open)).toEqual(open);
    expect(ClientCommand.parse({ ...open, spec: null, description: 'd' })).toMatchObject({ spec: null, description: 'd' });
  });
  it('rejects an empty or long title, a bad type and a bad severity', () => {
    expect(ClientCommand.safeParse({ ...open, title: '  ' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...open, title: 'x'.repeat(121) }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...open, type: 'FEATURE' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...open, severity: 'urgent' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...open, description: 'x'.repeat(2001) }).success).toBe(false);
  });
  it('rejects a title with line breaks and a spec that could be read as an option', () => {
    for (const title of ['a\nb', 'a\r\nb', 'a b']) expect(ClientCommand.safeParse({ ...open, title }).success).toBe(false);
    for (const spec of ['--help', '-', '-x', 'Spec', 'a b']) expect(ClientCommand.safeParse({ ...open, spec }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...open, spec: 'orders' }).success).toBe(true);
  });
  it('accepts free text starting with -- in the description (it travels as a single --flag=value token)', () => {
    expect(ClientCommand.safeParse({ ...open, description: '--type=HOTFIX' }).success).toBe(true);
  });
});

describe('fix ids past 999', () => {
  it('closes and reports a four digit sequence', () => {
    expect(ClientCommand.safeParse({ ...close, fix: 'FIX-e-burgos-034-1000' }).success).toBe(true);
    expect(ClientCommand.safeParse({ ...close, fix: 'FIX-e-burgos-1000' }).success).toBe(true);
    expect(KitFixResult.parse({ ok: true, fix: 'FIX-e-burgos-034-1000' }).fix).toBe('FIX-e-burgos-034-1000');
    expect(ClientCommand.safeParse({ ...close, fix: 'FIX-e-burgos-034-10000' }).success).toBe(false);
  });
});

describe('kit.fix.close', () => {
  it('parses a total token count or the in/out pair', () => {
    expect(ClientCommand.parse(close)).toEqual(close);
    const pair = { ...close, tokens: undefined, tokensIn: 100, tokensOut: 20 };
    expect(ClientCommand.parse(pair)).toMatchObject({ tokensIn: 100, tokensOut: 20 });
  });
  it('rejects missing, mixed or half usage', () => {
    expect(ClientCommand.safeParse({ ...close, tokens: undefined }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, tokensIn: 1, tokensOut: 1 }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, tokens: undefined, tokensIn: 1 }).success).toBe(false);
  });
  it('rejects bad ids, empty files and paths that escape the repo', () => {
    expect(ClientCommand.safeParse({ ...close, fix: 'fix-1' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, files: [] }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, files: ['../x'] }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, files: ['/etc/passwd'] }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, files: Array.from({ length: 201 }, (_, i) => `f${i}.ts`) }).success).toBe(false);
  });
  it('rejects a bad model, effort and test length', () => {
    expect(ClientCommand.safeParse({ ...close, model: 'gpt' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, effort: 'ultra' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...close, test: 'x'.repeat(501) }).success).toBe(false);
    expect(ClientCommand.parse({ ...close, model: 'claude/opus-4.1', approx: true, test: 't' })).toMatchObject({ approx: true });
  });
});

describe('kit.reservations.*', () => {
  const spec = 'spec-e-burgos-034-studio-parallel-kit';
  it('parses list, reserve, release and prune', () => {
    expect(ClientCommand.parse({ ...base, cmd: 'kit.reservations.list' }).cmd).toBe('kit.reservations.list');
    const reserve = { ...base, cmd: 'kit.reservations.reserve', spec, app: 'apps/studio', ep: 3, comp: 500, migration: true };
    expect(ClientCommand.parse(reserve)).toEqual(reserve);
    expect(ClientCommand.parse({ ...base, cmd: 'kit.reservations.release', spec })).toMatchObject({ spec });
    expect(ClientCommand.parse({ ...base, cmd: 'kit.reservations.prune' }).cmd).toBe('kit.reservations.prune');
  });
  it('bounds the ranges and the spec', () => {
    const reserve = { ...base, cmd: 'kit.reservations.reserve', spec };
    expect(ClientCommand.safeParse({ ...reserve, ep: 0 }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...reserve, comp: 501 }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...reserve, spec: '../x' }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...reserve, app: 'a b' }).success).toBe(false);
  });
});

describe('kit.mergeDrivers and kit.format', () => {
  it('parse as bare commands', () => {
    for (const name of ['kit.mergeDrivers.status', 'kit.mergeDrivers.install', 'kit.format.check', 'kit.format.apply']) {
      expect(ClientCommand.parse({ ...base, cmd: name }).cmd).toBe(name);
    }
  });
});

describe('kit.verify.run maxWorkers', () => {
  const cmd = { ...base, cmd: 'kit.verify.run', app: 'apps/studio', level: 'quick' };
  it('accepts 1 to 64 and rejects the rest', () => {
    expect(ClientCommand.parse({ ...cmd, maxWorkers: 2 })).toMatchObject({ maxWorkers: 2 });
    expect(ClientCommand.safeParse({ ...cmd, maxWorkers: 0 }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...cmd, maxWorkers: 65 }).success).toBe(false);
    expect(ClientCommand.safeParse({ ...cmd, maxWorkers: 1.5 }).success).toBe(false);
  });
});

describe('results', () => {
  it('parses KitFixResult success and error shapes', () => {
    expect(KitFixResult.parse({ ok: true, fix: 'FIX-e-burgos-001', document: 'sdd/fixes/x.md', marker: 'SDD-BIND fix=x' }).ok).toBe(true);
    expect(KitFixResult.parse({ ok: false, error: 'boom' })).toEqual({ ok: false, error: 'boom' });
  });
  it('parses reservations and tolerates an unknown policy', () => {
    const reservation = { spec: 's', app: 'apps/x', created_at: '2026-12-01', ep: { from: 1, to: 3 }, migration: '001' };
    expect(KitReservations.parse({ policy: 'warn', reservations: [reservation] }).reservations[0]).toMatchObject(reservation);
    expect(KitReservations.parse({ policy: 'odd', reservations: [] }).policy).toBe('warn');
  });
  it('parses merge drivers and registry format', () => {
    const drivers = { drivers: { json: true, constitution: false, generated: true }, attributes: true };
    expect(KitMergeDrivers.parse(drivers)).toEqual({ ...drivers, repository: true });
    expect(KitRegistryFormat.parse({ files: ['global.json'] }).files).toEqual(['global.json']);
  });
  it('accepts the per-driver states and node of newer kits and tolerates unknown values', () => {
    const drivers = { drivers: { json: true, constitution: true, generated: false }, attributes: true, repository: true };
    const states = { json: 'ok', constitution: 'outdated', generated: 'script missing' };
    expect(KitMergeDrivers.parse({ ...drivers, states, node: false })).toEqual({ ...drivers, states, node: false });
    expect(KitMergeDrivers.parse({ ...drivers, states: { ...states, json: 'weird' }, node: 'x' })).toMatchObject({ states: { json: undefined, constitution: 'outdated' }, node: undefined });
  });
  it('keeps the snapshot compatible without verifyMaxWorkers and tolerates a bad one', () => {
    const snapshot = { project: 'p', profile: 'team', kitVersion: null, specs: [], cycles: [], fixes: [], agents: [], skills: [], gateMode: 'block', pricing: null, stale: [] };
    expect(WorkspaceSnapshot.parse(snapshot).verifyMaxWorkers).toBeUndefined();
    expect(WorkspaceSnapshot.parse({ ...snapshot, verifyMaxWorkers: 4 }).verifyMaxWorkers).toBe(4);
    expect(WorkspaceSnapshot.parse({ ...snapshot, verifyMaxWorkers: 'x' }).verifyMaxWorkers).toBeUndefined();
  });
});

describe('kit.fix.open author', () => {
  const open = { kind: 'command', id: 'c1', cmd: 'kit.fix.open', spec: null, title: 'T', type: 'FIX', severity: 'low' };
  it('accepts a GitHub-style login in any case and rejects the rest', () => {
    expect(ClientCommand.parse({ ...open, author: 'E-Burgos' })).toMatchObject({ author: 'E-Burgos' });
    for (const bad of ['-x', 'a b', '', 'a'.repeat(40), 'a_b']) expect(ClientCommand.safeParse({ ...open, author: bad }).success).toBe(false);
  });
});
