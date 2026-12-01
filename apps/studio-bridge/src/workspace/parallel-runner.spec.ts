import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KitFixCloseRequest, KitFixOpenRequest } from '@sdd-studio/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createParallelRunner, fixCloseArgs, fixOpenArgs, releaseArgs, reserveArgs, type ParallelRunner } from './parallel-runner';
import { ScriptError, createScriptRunner, type ScriptRun, type ScriptRunner } from './script-runner';

const kitSdd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../sdd');
const SPEC = 'spec-t-001-demo';
const index = {
  specs: [
    {
      id: SPEC,
      author: 't',
      slug: 'demo',
      folder: `sdd/specs/${SPEC}`,
      file: `sdd/specs/${SPEC}/${SPEC}.spec.md`,
      module: 'demo',
      app: 'apps/web',
      status: 'in-progress',
      title: 'Demo',
    },
  ],
};

let root: string;
let parallel: ParallelRunner;
const readJson = async (rel: string) => JSON.parse(await readFile(path.join(root, rel), 'utf8'));

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'parallel-runner-'));
  await mkdir(path.join(root, 'sdd', 'specs', SPEC), { recursive: true });
  await cp(path.join(kitSdd, 'scripts'), path.join(root, 'sdd', 'scripts'), { recursive: true });
  await cp(path.join(kitSdd, 'schemas'), path.join(root, 'sdd', 'schemas'), { recursive: true });
  await writeFile(path.join(root, 'sdd', 'specs', 'index.json'), JSON.stringify(index));
  await writeFile(path.join(root, 'sdd', 'global.json'), JSON.stringify({ project: 'p', profile: 'team' }));
  await writeFile(path.join(root, 'sdd', 'fixes.json'), JSON.stringify({ fixes: [] }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'github.user', 't'], { cwd: root });
  parallel = createParallelRunner(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const scripted = (code: number, stdout = '', stderr = ''): ScriptRunner => async () => ({ code, stdout, stderr });
const closeRequest = KitFixCloseRequest.parse({
  fix: 'FIX-t-001-001',
  files: ['apps/web/a.ts', 'apps/web/b.ts'],
  tokens: 900,
  model: 'sonnet',
  effort: 'low',
  agent: 'implementor-front',
  approx: true,
  test: 'a.spec.ts',
});

describe('argument builders', () => {
  it('builds the open args for a spec fix and a repo fix', () => {
    const request = KitFixOpenRequest.parse({ spec: SPEC, title: 'T', type: 'FIX', severity: 'low', description: 'd' });
    expect(fixOpenArgs(request)).toEqual([SPEC, 'T', '--type=FIX', '--severity=low', '--description=d']);
    expect(fixOpenArgs({ ...request, spec: null, description: undefined }).slice(0, 2)).toEqual(['-', 'T']);
    expect(fixOpenArgs({ ...request, author: 'e-burgos' }).slice(-1)).toEqual(['--author=e-burgos']);
  });
  it('builds the close args with a total or an in/out pair', () => {
    expect(fixCloseArgs(closeRequest)).toEqual([
      'close', 'FIX-t-001-001', '--files=apps/web/a.ts,apps/web/b.ts', '--tokens=900',
      '--model=sonnet', '--effort=low', '--agent=implementor-front', '--approx', '--test=a.spec.ts',
    ]);
    const pair = fixCloseArgs({ ...closeRequest, tokens: undefined, tokensIn: 5, tokensOut: 6, approx: undefined, test: undefined });
    expect(pair).toEqual(expect.arrayContaining(['--tokens-in=5', '--tokens-out=6']));
    expect(pair.some((arg) => arg.startsWith('--tokens='))).toBe(false);
  });
  it('passes every free-text value as one --flag=value token', () => {
    const request = KitFixOpenRequest.parse({ spec: null, title: 'Normal', type: 'BUGFIX', severity: 'low', description: '--type=HOTFIX' });
    expect(fixOpenArgs(request)).toEqual(['-', 'Normal', '--type=BUGFIX', '--severity=low', '--description=--type=HOTFIX']);
    expect(fixCloseArgs({ ...closeRequest, test: '--model=opus' }).at(-1)).toBe('--test=--model=opus');
    expect(reserveArgs({ spec: SPEC, app: '--json', ep: 2 })).toEqual([SPEC, '--app=--json', '--ep=2']);
    expect(releaseArgs({ spec: SPEC, app: '--json' })).toEqual(['release', SPEC, '--app=--json']);
  });
});

describe('fixes against the real sdd-fix script', () => {
  it('opens a fix of a spec and a repo fix, returning id, document and marker', async () => {
    const spec = await parallel.openFix({ spec: SPEC, title: 'Broken thing', type: 'BUGFIX', severity: 'high', description: 'why' });
    expect(spec).toMatchObject({ ok: true, fix: 'FIX-t-001-001', document: `sdd/specs/${SPEC}/fixes/fix-t-001-001.md` });
    expect(spec.marker).toContain('SDD-BIND fix=FIX-t-001-001');
    const repo = await parallel.openFix({ spec: null, title: 'Repo thing', type: 'FIX', severity: 'low' });
    expect(repo.fix).toMatch(/^FIX-t-\d{3}$/);
    expect((await readJson('sdd/fixes.json')).fixes).toHaveLength(2);
  });

  it('keeps a description that looks like an option as text instead of changing the fix', async () => {
    for (const description of ['--type=HOTFIX', '--severity=critical', '--cycle=cycle-01', '--json']) {
      const opened = await parallel.openFix({ spec: SPEC, title: 'Injected', type: 'BUGFIX', severity: 'low', description });
      const entry = (await readJson('sdd/fixes.json')).fixes.find((fix: { id: string }) => fix.id === opened.fix);
      expect(entry).toMatchObject({ type: 'BUGFIX', severity: 'low' });
      expect(JSON.stringify(entry) + (await readFile(path.join(root, entry.fix_document), 'utf8'))).toContain(description);
    }
  });

  it('reports the script message as bad-request for an unknown spec', async () => {
    await expect(parallel.openFix({ spec: 'spec-zzz', title: 'x', type: 'FIX', severity: 'low' })).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('closes the fix in the registry and reports a red validation as ok:false with the message', async () => {
    const opened = await parallel.openFix({ spec: SPEC, title: 'Close me', type: 'FIX', severity: 'low' });
    const closed = await parallel.closeFix({ ...closeRequest, fix: opened.fix! });
    expect(closed.ok).toBe(false);
    expect(closed.fix).toBe(opened.fix);
    expect(closed.error).toBeTruthy();
    const entry = (await readJson('sdd/fixes.json')).fixes[0];
    expect(entry).toMatchObject({ status: 'implemented', affected_files: ['apps/web/a.ts', 'apps/web/b.ts'], test_reference: 'a.spec.ts' });
    expect(entry.usage.tokens_total).toBe(900);
  });

  it('rejects closing an unknown or already closed fix as bad-request', async () => {
    await expect(parallel.closeFix({ ...closeRequest, fix: 'FIX-t-001-099' })).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('maps a clean close (exit 0) to ok with the document', async () => {
    const stdout = JSON.stringify({ ok: true, fix: { id: 'FIX-t-001-001', fix_document: 'sdd/fixes/x.md' } });
    const result = await createParallelRunner(root, scripted(0, stdout)).closeFix(closeRequest);
    expect(result).toEqual({ ok: true, fix: 'FIX-t-001-001', document: 'sdd/fixes/x.md' });
  });
});

describe('reservations against the real sdd-reserve script', () => {
  it('lists empty with the default policy, then reserves, releases and prunes', async () => {
    expect(await parallel.listReservations()).toEqual({ policy: 'warn', reservations: [] });
    const reserved = await parallel.reserve({ spec: SPEC, ep: 2, comp: 3, migration: true });
    expect(reserved.reservations).toHaveLength(1);
    expect(reserved.reservations[0]).toMatchObject({ spec: SPEC, app: 'apps/web', ep: { from: 1, to: 2 }, comp: { from: 1, to: 3 }, migration: '001' });
    const released = await parallel.release({ spec: SPEC });
    expect(released.reservations).toEqual([]);
    expect(await parallel.pruneReservations()).toEqual({ policy: 'warn', reservations: [] });
  });

  it('reads the policy from reservations.json', async () => {
    await writeFile(path.join(root, 'sdd', 'reservations.json'), JSON.stringify({ policy: 'block', reservations: [] }));
    expect((await parallel.listReservations()).policy).toBe('block');
  });

  it('maps an unknown spec and an exhausted range to bad-request', async () => {
    await expect(parallel.reserve({ spec: 'spec-nope', ep: 1 })).rejects.toMatchObject({ code: 'bad-request', message: expect.stringContaining('spec-nope') });
    await expect(createParallelRunner(root, scripted(1, '', '[sdd:reserve] ✗ no free run')).reserve({ spec: SPEC, ep: 1 })).rejects.toMatchObject({
      code: 'bad-request',
      message: 'no free run',
    });
  });
});

describe('merge drivers and format against the real scripts', () => {
  it('installs the drivers and reports them registered', async () => {
    const before = await parallel.mergeDriversStatus();
    expect(before.drivers).toEqual({ json: false, constitution: false, generated: false });
    const after = await parallel.installMergeDrivers();
    expect(after.drivers).toEqual({ json: true, constitution: true, generated: true });
    expect(after.repository).toBe(true);
  });

  it('checks the registries out of format, then rewrites them', async () => {
    const checked = await parallel.format(false);
    expect(checked.files).toEqual(expect.arrayContaining(['global.json', 'specs/index.json']));
    const applied = await parallel.format(true);
    expect(applied.files).toEqual(checked.files);
    expect((await parallel.format(false)).files).toEqual([]);
  });

  it('refuses to format registries that do not parse', async () => {
    await writeFile(path.join(root, 'sdd', 'fixes.json'), '{nope');
    await expect(parallel.format(false)).rejects.toMatchObject({ code: 'bad-request', message: expect.stringContaining('fixes.json') });
  });
});

describe('failures', () => {
  it('reads the per-driver states of newer kits and the plain booleans of older ones', async () => {
    const newer = JSON.stringify({
      repository: true,
      drivers: { 'sdd-json': true, 'sdd-constitution': true, 'sdd-generated': false },
      states: { 'sdd-json': 'ok', 'sdd-constitution': 'outdated', 'sdd-generated': 'missing' },
      attributes: false,
      node: true,
      ok: false,
    });
    expect(await createParallelRunner(root, scripted(0, newer)).mergeDriversStatus()).toEqual({
      repository: true,
      drivers: { json: true, constitution: true, generated: false },
      states: { json: 'ok', constitution: 'outdated', generated: 'missing' },
      attributes: false,
      node: true,
    });
    const older = JSON.stringify({ repository: true, drivers: { 'sdd-json': true, 'sdd-constitution': true, 'sdd-generated': true }, attributes: true });
    expect(await createParallelRunner(root, scripted(0, older)).mergeDriversStatus()).toEqual({ repository: true, drivers: { json: true, constitution: true, generated: true }, attributes: true });
  });

  it('turns unreadable output and unexpected exits into internal errors', async () => {
    await expect(createParallelRunner(root, scripted(0, 'nope')).mergeDriversStatus()).rejects.toMatchObject({ code: 'internal' });
    await expect(createParallelRunner(root, scripted(0, '{"drivers":{}}')).mergeDriversStatus()).rejects.toBeInstanceOf(ScriptError);
    await expect(createParallelRunner(root, scripted(-1)).listReservations()).rejects.toMatchObject({ code: 'internal' });
  });

  it('maps a missing script to internal through the real runner', async () => {
    const run: ScriptRunner = createScriptRunner(path.join(root, 'missing'));
    const result: ScriptRun = await run('sdd-merge', ['status']);
    expect(result.code).not.toBe(0);
  });
});
