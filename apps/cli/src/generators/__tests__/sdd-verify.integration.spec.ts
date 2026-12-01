import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { resolve, join } from 'node:path';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { hostname, tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';
import { createSpec } from '../spec.generator.js';

type VerifyResult = {
  app: string;
  level: string;
  unit: string;
  ok: boolean;
  commit: string | null;
  dirty: string[];
  commands: { command: string; exit_code: number; skipped: boolean }[];
};

describe.skipIf(process.platform === 'win32')('sdd-verify.mjs (integration)', () => {
  let parent: string;
  let ws: string;
  let lockDir: string;
  let cycleDir: string;
  let specId: string;

  const git = (...args: string[]) => execFileSync('git', ['-C', ws, ...args], { encoding: 'utf-8' });

  const inheritedEnv = () => {
    const { SDD_MAX_WORKERS: _workers, NX_PARALLEL: _parallel, ...rest } = process.env;
    return rest;
  };

  const runVerify = (args: string[], env: Record<string, string> = {}) => {
    const run = spawnSync('node', [resolve(ws, 'sdd/scripts/sdd-verify.mjs'), ...args], {
      encoding: 'utf-8',
      cwd: ws,
      env: { ...inheritedEnv(), SDD_VERIFY_LOCK_DIR: lockDir, ...env },
    });
    return { status: run.status, output: `${run.stdout ?? ''}${run.stderr ?? ''}`, stdout: run.stdout ?? '' };
  };

  const writeConfig = async (entry: Record<string, unknown>) => {
    await fs.writeJSON(resolve(ws, 'sdd/verify.json'), { $schema: './schemas/verify.schema.json', 'apps/demo-api': entry });
  };

  const resultPath = (name: string, app = 'apps-demo-api') => join(cycleDir, 'artifacts/verify', app, name);
  const readResult = (name: string) => JSON.parse(readFileSync(resultPath(name), 'utf-8')) as VerifyResult;

  beforeAll(async () => {
    parent = mkdtempSync(resolve(tmpdir(), 'harness verify '));
    ws = join(parent, 'work space');
    await fs.ensureDir(ws);
    await generateSDD(ws, {
      projectName: 'verify-proj',
      description: 'Workspace used to exercise sdd:verify.',
      packageScope: '@verify',
      apps: [{ name: 'demo-api', type: 'nestjs' }],
      libs: [],
      services: [],
      sddProfile: 'solo',
    }, { mergePackageJson: true });
    const created = await createSpec(ws, { slug: 'orders', author: 'eburgos', app: 'apps/demo-api', title: 'Orders' });
    specId = created.specId;
    cycleDir = resolve(ws, created.folder, 'cycles', 'cycle-01');
    await fs.ensureDir(cycleDir);
    await fs.writeJSON(resolve(cycleDir, 'cycle.json'), {
      cycle: 1, module: 'orders', spec: specId, apps: ['apps/demo-api'], flow: 'lite', status: 'in-progress', started_at: '2026-09-08',
    });
    git('init', '-q');
    git('config', 'user.email', 't@t.t');
    git('config', 'user.name', 't');
    writeFileSync(join(ws, 'src.txt'), 'one');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    lockDir = join(parent, 'locks');
  });

  afterAll(() => rmSync(parent, { recursive: true, force: true }));

  beforeEach(() => {
    rmSync(join(cycleDir, 'artifacts/verify'), { recursive: true, force: true });
    rmSync(lockDir, { recursive: true, force: true });
  });

  it('kit ships the sdd:verify script and an empty verify.json', async () => {
    const pkg = await fs.readJSON(resolve(ws, 'package.json'));
    expect(pkg.scripts['sdd:verify']).toBe('node sdd/scripts/sdd-verify.mjs');
    expect(existsSync(resolve(ws, 'sdd/schemas/verify.schema.json'))).toBe(true);
  });

  it('runs an ok sequence compactly, writes the result and self-ignores the logs dir', async () => {
    await writeConfig({ quick: ['node -e "console.log([78,79,73,83,89].map(c=>String.fromCharCode(c)).join(\'\'))"', 'node -e "0"'] });
    const run = runVerify(['demo-api', 'quick', '--unit', 'TASK-001']);
    expect(run.status).toBe(0);
    expect(run.output).not.toContain('NOISY');
    expect(run.output).toContain('✔');
    expect(run.output).toContain('verify apps/demo-api quick OK');
    const result = readResult('TASK-001-quick.json');
    expect(result.ok).toBe(true);
    expect(result.unit).toBe('TASK-001');
    expect(result.commit).toBe(git('rev-parse', 'HEAD').trim());
    expect(result.commands).toHaveLength(2);
    const logs = join(cycleDir, 'artifacts/verify/logs');
    expect(readFileSync(join(logs, '.gitignore'), 'utf-8')).toBe('*\n');
    expect(readdirSync(join(logs, 'apps-demo-api')).filter((name) => name.endsWith('.log'))).toHaveLength(2);
  });

  it('stops at the first failing command with exit 1 and prints the tail and the log path', async () => {
    await writeConfig({ quick: ['node -e "console.error(\'BOOM-LINE\');process.exit(3)"', 'node -e "0"'] });
    const run = runVerify(['apps/demo-api', 'quick']);
    expect(run.status).toBe(1);
    expect(run.output).toContain('✘');
    expect(run.output).toContain('BOOM-LINE');
    expect(run.output).toContain('full log:');
    const result = readResult('cycle-quick.json');
    expect(result.ok).toBe(false);
    expect(result.commands).toHaveLength(1);
    expect(result.commands[0].exit_code).toBe(3);
  });

  it('skips {files} commands without --files and quotes them when given', async () => {
    await writeConfig({ quick: ['node -e "process.exit(process.argv.length>1?0:0)" {files}'] });
    const skipped = runVerify(['demo-api', 'quick', '--json']);
    expect(skipped.status).toBe(0);
    expect(JSON.parse(skipped.stdout).commands[0].skipped).toBe(true);
    const used = runVerify(['demo-api', 'quick', '--files', 'a b.ts,c.ts', '--json']);
    const command = JSON.parse(used.stdout).commands[0];
    expect(command.skipped).toBe(false);
    expect(command.command).toContain(`'a b.ts' 'c.ts'`);
  });

  it('exits 3 when the subproject has no entry or the level is empty, 2 on bad usage', async () => {
    await writeConfig({ full: ['node -e "0"'] });
    expect(runVerify(['demo-api', 'quick']).status).toBe(3);
    expect(runVerify(['ghost', 'full']).status).toBe(3);
    expect(runVerify(['demo-api']).status).toBe(2);
    expect(runVerify(['demo-api', 'quick', '--reuse']).status).toBe(2);
  });

  it('--reuse reuses a green full result while only sdd/ moves, and reruns when code moves', async () => {
    await writeConfig({ full: ['node -e "0"'] });
    expect(runVerify(['demo-api', 'full', '--unit', 'B-01']).status).toBe(0);
    writeFileSync(join(ws, 'sdd/notes.md'), 'x');
    git('add', '-A');
    git('commit', '-q', '-m', 'sdd only');
    const reused = runVerify(['demo-api', 'full', '--reuse']);
    expect(reused.status).toBe(0);
    expect(reused.output).toContain('reused');
    expect(existsSync(resultPath('cycle-full.json'))).toBe(false);
    writeFileSync(join(ws, 'src.txt'), 'two');
    git('add', '-A');
    git('commit', '-q', '-m', 'code');
    const rerun = runVerify(['demo-api', 'full', '--reuse']);
    expect(rerun.output).not.toContain('reused');
    expect(rerun.output).toContain('verify apps/demo-api full OK');
    expect(existsSync(resultPath('cycle-full.json'))).toBe(true);
  });

  it('--reuse does not reuse when a non-sdd file is dirty', async () => {
    await writeConfig({ full: ['node -e "0"'] });
    expect(runVerify(['demo-api', 'full', '--unit', 'B-01']).status).toBe(0);
    writeFileSync(join(ws, 'src.txt'), 'dirty');
    const run = runVerify(['demo-api', 'full', '--reuse']);
    expect(run.output).not.toContain('reused');
    expect(readResult('cycle-full.json').dirty).toEqual(['src.txt']);
    git('checkout', '--', 'src.txt');
  });

  it('a second process waits on the lease and exits 75 after --wait, then proceeds once released', async () => {
    await writeConfig({ full: ['node -e "setTimeout(()=>{},1500)"'], full_exclusive: true });
    const holder = spawn('node', [resolve(ws, 'sdd/scripts/sdd-verify.mjs'), 'demo-api', 'full'], {
      cwd: ws,
      env: { ...process.env, SDD_VERIFY_LOCK_DIR: lockDir },
      stdio: 'ignore',
    });
    const holderDone = new Promise((done) => holder.on('close', done));
    const lockFile = join(lockDir, 'verify-full.lock');
    for (let attempts = 0; attempts < 100 && !existsSync(lockFile); attempts++) await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(lockFile)).toBe(true);
    const blocked = runVerify(['demo-api', 'full', '--wait', '1']);
    expect(blocked.status).toBe(75);
    expect(blocked.output).toContain('waiting for the full-verify lease');
    await holderDone;
    expect(existsSync(lockFile)).toBe(false);
  });

  it('takes a stale lease whose pid is dead and releases it after the run', async () => {
    await writeConfig({ full: ['node -e "0"'], full_exclusive: true });
    await fs.ensureDir(lockDir);
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    writeFileSync(join(lockDir, 'verify-full.lock'), JSON.stringify({ pid: dead, host: hostname(), repo: '/gone' }));
    expect(runVerify(['demo-api', 'full']).status).toBe(0);
    expect(existsSync(join(lockDir, 'verify-full.lock'))).toBe(false);
  });

  it('releases the lease when the command fails', async () => {
    await writeConfig({ full: ['node -e "process.exit(1)"'], full_exclusive: true });
    expect(runVerify(['demo-api', 'full']).status).toBe(1);
    expect(existsSync(join(lockDir, 'verify-full.lock'))).toBe(false);
  });

  it('releases the lease when the process is terminated', async () => {
    await writeConfig({ full: ['node -e "setTimeout(()=>{},10000)"'], full_exclusive: true });
    const child = spawn('node', [resolve(ws, 'sdd/scripts/sdd-verify.mjs'), 'demo-api', 'full'], {
      cwd: ws,
      env: { ...process.env, SDD_VERIFY_LOCK_DIR: lockDir },
      stdio: 'ignore',
    });
    const closed = new Promise((done) => child.on('close', done));
    const lockFile = join(lockDir, 'verify-full.lock');
    for (let attempts = 0; attempts < 100 && !existsSync(lockFile); attempts++) await new Promise((r) => setTimeout(r, 50));
    child.kill('SIGTERM');
    await closed;
    expect(existsSync(lockFile)).toBe(false);
  });

  it('SIGTERM kills the whole tree of the running command and releases the lease', async () => {
    const pidFile = join(parent, 'grandchild.pid');
    const grandchild = `node -e "require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)" '${pidFile}'`;
    await writeConfig({ full: [`sh -c "${grandchild.replace(/"/g, '\\"')} & wait"`], full_exclusive: true });
    const child = spawn('node', [resolve(ws, 'sdd/scripts/sdd-verify.mjs'), 'demo-api', 'full'], {
      cwd: ws,
      env: { ...process.env, SDD_VERIFY_LOCK_DIR: lockDir },
      stdio: 'ignore',
    });
    const closed = new Promise((done) => child.on('close', done));
    for (let attempts = 0; attempts < 200 && !existsSync(pidFile); attempts++) await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(pidFile)).toBe(true);
    const grandchildPid = Number(readFileSync(pidFile, 'utf-8'));
    expect(() => process.kill(grandchildPid, 0)).not.toThrow();
    child.kill('SIGTERM');
    await closed;
    for (let attempts = 0; attempts < 100; attempts++) {
      try {
        process.kill(grandchildPid, 0);
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(() => process.kill(grandchildPid, 0)).toThrow();
    expect(existsSync(join(lockDir, 'verify-full.lock'))).toBe(false);
  });

  const sigtermAndMeasure = async (args: string[], pidFile: string) => {
    const child = spawn('node', [resolve(ws, 'sdd/scripts/sdd-verify.mjs'), ...args], {
      cwd: ws,
      env: { ...process.env, SDD_VERIFY_LOCK_DIR: lockDir },
      stdio: 'ignore',
    });
    const closed = new Promise((done) => child.on('close', done));
    for (let attempts = 0; attempts < 200 && !existsSync(pidFile); attempts++) await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number(readFileSync(pidFile, 'utf-8'));
    const signalledAt = Date.now();
    child.kill('SIGTERM');
    await closed;
    return { pid, elapsed: Date.now() - signalledAt };
  };

  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('keeps the lease until a command that traps SIGTERM is dead, then SIGKILLs it within the grace period', async () => {
    const pidFile = join(parent, 'trapper.pid');
    const trapper = `node -e "process.on('SIGTERM',()=>{});require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)" '${pidFile}'`;
    await writeConfig({ full: [trapper], full_exclusive: true });
    const lockFile = join(lockDir, 'verify-full.lock');
    const { pid, elapsed } = await sigtermAndMeasure(['demo-api', 'full'], pidFile);
    for (let attempts = 0; attempts < 100 && alive(pid); attempts++) await new Promise((r) => setTimeout(r, 50));
    expect(alive(pid)).toBe(false);
    expect(elapsed).toBeGreaterThanOrEqual(4000);
    expect(elapsed).toBeLessThan(9000);
    expect(existsSync(lockFile)).toBe(false);
  }, 30000);

  it('kills the command tree on SIGTERM even without the lease (quick run)', async () => {
    const pidFile = join(parent, 'quick.pid');
    const grandchild = `node -e "require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)" '${pidFile}'`;
    await writeConfig({ quick: [`sh -c "${grandchild.replace(/"/g, '\\"')} & wait"`] });
    const { pid } = await sigtermAndMeasure(['demo-api', 'quick'], pidFile);
    for (let attempts = 0; attempts < 100 && alive(pid); attempts++) await new Promise((r) => setTimeout(r, 50));
    expect(alive(pid)).toBe(false);
  });

  it('never rewrites an unparsable verify.json on --init, and strips a BOM', async () => {
    const file = resolve(ws, 'sdd/verify.json');
    const broken = '{ "apps/demo-api": { "quick": ["keep me"] ,, }';
    writeFileSync(file, broken);
    const init = runVerify(['--init']);
    expect(init.status).toBe(2);
    expect(init.output).toContain('sdd/verify.json is not valid JSON — fix it first');
    expect(readFileSync(file, 'utf-8')).toBe(broken);
    expect(runVerify(['demo-api', 'quick']).status).toBe(2);
    writeFileSync(file, `﻿${JSON.stringify({ 'apps/demo-api': { quick: ['node -e "0"'] } })}`);
    expect(runVerify(['demo-api', 'quick']).status).toBe(0);
  });

  it('--reuse does not reuse a green result produced by another command list', async () => {
    await writeConfig({ full: ['node -e "0"'] });
    expect(runVerify(['demo-api', 'full', '--unit', 'B-01']).status).toBe(0);
    expect(runVerify(['demo-api', 'full', '--reuse']).output).toContain('reused');
    await writeConfig({ full: ['node -e "0"', 'node -e "process.exit(1)"'] });
    const changed = runVerify(['demo-api', 'full', '--reuse']);
    expect(changed.output).not.toContain('reused');
    expect(changed.status).toBe(1);
  });

  it('keeps the results of two subprojects of one cycle apart', async () => {
    const globalFile = resolve(ws, 'sdd/global.json');
    await fs.writeJSON(resolve(ws, 'sdd/verify.json'), {
      'apps/demo-api': { quick: ['node -e "0"'] },
      'libs/shared': { quick: ['node -e "process.exit(4)"'] },
    });
    const cycleFile = join(cycleDir, 'cycle.json');
    const original = readFileSync(cycleFile, 'utf-8');
    const cycle = JSON.parse(original);
    cycle.apps = ['apps/demo-api', 'libs/shared'];
    writeFileSync(cycleFile, JSON.stringify(cycle));
    try {
      const flags = ['--spec', specId, '--cycle', 'cycle-01'];
      expect(runVerify(['apps/demo-api', 'quick', ...flags]).status).toBe(0);
      expect(runVerify(['libs/shared', 'quick', ...flags]).status).toBe(1);
      expect(readResult('cycle-quick.json').ok).toBe(true);
      expect((JSON.parse(readFileSync(resultPath('cycle-quick.json', 'libs-shared'), 'utf-8')) as VerifyResult).ok).toBe(false);
    } finally {
      writeFileSync(cycleFile, original);
    }
    expect(existsSync(globalFile)).toBe(true);
  });

  it('says SKIPPED instead of OK when a quick run skipped every command', async () => {
    await writeConfig({ quick: ['node -e "0" {files}'] });
    const run = runVerify(['demo-api', 'quick']);
    expect(run.status).toBe(0);
    expect(run.output).toContain('verify apps/demo-api quick SKIPPED — no command ran (all need --files)');
    expect(run.output).not.toContain('quick OK');
    const result = readResult('cycle-quick.json');
    expect(result.ok).toBe(true);
    expect(result.commands.every((command) => command.skipped)).toBe(true);
  });

  it('reports an ambiguous --spec with its candidates and a missing flag value as usage errors', async () => {
    await writeConfig({ quick: ['node -e "0"'] });
    const specs = await fs.readJSON(resolve(ws, 'sdd/specs/index.json'));
    const extra = { ...specs.specs[0], id: `${specId}-bis`, folder: `${specs.specs[0].folder}-bis` };
    await fs.writeJSON(resolve(ws, 'sdd/specs/index.json'), { ...specs, specs: [...specs.specs, extra] });
    await fs.copy(resolve(ws, specs.specs[0].folder), resolve(ws, extra.folder));
    try {
      const ambiguous = runVerify(['demo-api', 'quick', '--spec', 'orders']);
      expect(ambiguous.status).toBe(2);
      expect(ambiguous.output).toContain('ambiguous');
      expect(ambiguous.output).toContain(`${specId}/cycle-01`);
      expect(ambiguous.output).toContain(`${specId}-bis/cycle-01`);
    } finally {
      await fs.writeJSON(resolve(ws, 'sdd/specs/index.json'), specs);
      await fs.remove(resolve(ws, extra.folder));
    }
    const missing = runVerify(['demo-api', 'full', '--wait']);
    expect(missing.status).toBe(2);
    expect(missing.output).toContain('--wait needs a value');
    expect(runVerify(['demo-api', 'quick', '--files']).output).toContain('--files needs a value');
  });

  it('passes a file name that starts with a dash as ./name', async () => {
    await writeConfig({ quick: ['node -e "0" {files}'] });
    const run = runVerify(['demo-api', 'quick', '--files', '-rf', '--json']);
    expect(JSON.parse(run.stdout).commands[0].command).toContain(`'./-rf'`);
  });

  it('lists non-ASCII dirty files unquoted', async () => {
    await writeConfig({ quick: ['node -e "0"'] });
    writeFileSync(join(ws, 'diseño.ts'), 'x');
    try {
      expect(JSON.parse(runVerify(['demo-api', 'quick', '--json']).stdout).dirty).toEqual(['diseño.ts']);
    } finally {
      rmSync(join(ws, 'diseño.ts'));
    }
  });

  it('leaves a lease held by someone else untouched when --wait gives up', async () => {
    await writeConfig({ full: ['node -e "0"'], full_exclusive: true });
    const lockFile = join(lockDir, 'verify-full.lock');
    await fs.ensureDir(lockDir);
    writeFileSync(lockFile, JSON.stringify({ pid: process.pid, host: hostname(), repo: '/other' }));
    const run = runVerify(['demo-api', 'full', '--wait', '0']);
    expect(run.status).toBe(75);
    expect(existsSync(lockFile)).toBe(true);
  });

  it('works outside a git repo: no commit, never reuses, no crash', async () => {
    const bare = mkdtempSync(resolve(tmpdir(), 'harness verify nogit '));
    try {
      await generateSDD(bare, {
        projectName: 'nogit', description: 'x', packageScope: '@n', apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
      }, { mergePackageJson: true });
      await fs.writeJSON(resolve(bare, 'sdd/verify.json'), { 'apps/demo-api': { full: ['node -e "0"'] } });
      const run = spawnSync('node', [resolve(bare, 'sdd/scripts/sdd-verify.mjs'), 'demo-api', 'full', '--reuse', '--json'], { encoding: 'utf-8', cwd: bare });
      expect(run.status).toBe(0);
      const parsed = JSON.parse(run.stdout) as VerifyResult;
      expect(parsed.commit).toBeNull();
      expect(parsed.dirty).toEqual([]);
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  it('--init seeds nx-style entries and never overwrites an existing one', async () => {
    const nxWs = mkdtempSync(resolve(tmpdir(), 'harness verify nx '));
    try {
      await generateSDD(nxWs, {
        projectName: 'nxp', description: 'x', packageScope: '@n', apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
      }, { mergePackageJson: true });
      writeFileSync(join(nxWs, 'nx.json'), '{}');
      await fs.ensureDir(join(nxWs, 'apps/demo-api'));
      await fs.writeJSON(join(nxWs, 'apps/demo-api/project.json'), { name: 'demo-api', targets: { test: {}, build: {} } });
      const script = resolve(nxWs, 'sdd/scripts/sdd-verify.mjs');
      const globalFile = resolve(nxWs, 'sdd/global.json');
      const globalDoc = await fs.readJSON(globalFile);
      globalDoc.monorepo.tools = { ghost: 'tools/ghost — tool' };
      await fs.writeJSON(globalFile, globalDoc);
      const first = spawnSync('node', [script, '--init'], { encoding: 'utf-8', cwd: nxWs });
      expect(first.status).toBe(0);
      expect(first.stdout).toContain('– tools/ghost: not an nx project yet (no project.json or package.json) — run pnpm sdd:verify --init again once it has code');
      const seeded = await fs.readJSON(resolve(nxWs, 'sdd/verify.json'));
      expect(seeded['apps/demo-api']).toEqual({
        quick: ['pnpm nx run-many -t lint test -p demo-api'],
        full: ['pnpm nx run-many -t lint test build -p demo-api'],
        full_exclusive: true,
      });
      expect(seeded['tools/ghost']).toBeUndefined();
      seeded['apps/demo-api'].quick = ['custom'];
      await fs.writeJSON(resolve(nxWs, 'sdd/verify.json'), seeded);
      spawnSync('node', [script, '--init'], { encoding: 'utf-8', cwd: nxWs });
      expect((await fs.readJSON(resolve(nxWs, 'sdd/verify.json')))['apps/demo-api'].quick).toEqual(['custom']);
    } finally {
      rmSync(nxWs, { recursive: true, force: true });
    }
  });

  it('--init infers package.json scripts for a non-nx repo', async () => {
    const pkgWs = mkdtempSync(resolve(tmpdir(), 'harness verify pkg '));
    try {
      await generateSDD(pkgWs, {
        projectName: 'pkgp', description: 'x', packageScope: '@n', apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
      }, { mergePackageJson: true });
      await fs.ensureDir(join(pkgWs, 'apps/demo-api'));
      await fs.writeJSON(join(pkgWs, 'apps/demo-api/package.json'), { name: '@n/demo-api', scripts: { test: 'x', build: 'y', lint: 'z' } });
      const run = spawnSync('node', [resolve(pkgWs, 'sdd/scripts/sdd-verify.mjs'), '--init'], { encoding: 'utf-8', cwd: pkgWs });
      expect(run.status).toBe(0);
      const seeded = await fs.readJSON(resolve(pkgWs, 'sdd/verify.json'));
      expect(seeded['apps/demo-api'].quick).toEqual(['pnpm --filter @n/demo-api run lint', 'pnpm --filter @n/demo-api run test']);
      expect(seeded['apps/demo-api'].full).toContain('pnpm --filter @n/demo-api run build');
      await fs.ensureDir(join(pkgWs, 'apps/web'));
      await fs.writeJSON(join(pkgWs, 'apps/web/package.json'), { name: '@n/web', scripts: { test: 'vitest run' } });
      const globalFile = resolve(pkgWs, 'sdd/global.json');
      const globalDoc = await fs.readJSON(globalFile);
      globalDoc.monorepo.apps = { ...globalDoc.monorepo.apps, web: 'apps/web — web' };
      await fs.writeJSON(globalFile, globalDoc);
      spawnSync('node', [resolve(pkgWs, 'sdd/scripts/sdd-verify.mjs'), '--init'], { encoding: 'utf-8', cwd: pkgWs });
      const withRunner = await fs.readJSON(resolve(pkgWs, 'sdd/verify.json'));
      expect(withRunner['apps/web'].quick).toEqual(['pnpm --filter @n/web run test --maxWorkers={max_workers}']);
    } finally {
      rmSync(pkgWs, { recursive: true, force: true });
    }
  });

  it('--init skips subprojects with no usable scripts and standalone libs without their own directory', async () => {
    const pkgWs = mkdtempSync(resolve(tmpdir(), 'harness verify skip '));
    try {
      await generateSDD(pkgWs, {
        projectName: 'skipp', description: 'x', packageScope: '@n', apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
      }, { mergePackageJson: true });
      const globalFile = resolve(pkgWs, 'sdd/global.json');
      const globalDoc = await fs.readJSON(globalFile);
      globalDoc.monorepo.tool = 'none (standalone repo)';
      globalDoc.monorepo.libs = { shared: 'libs/shared — lib' };
      await fs.writeJSON(globalFile, globalDoc);
      await fs.writeJSON(join(pkgWs, 'package.json'), { name: 'root', scripts: { test: 'x' } });
      const run = spawnSync('node', [resolve(pkgWs, 'sdd/scripts/sdd-verify.mjs'), '--init'], { encoding: 'utf-8', cwd: pkgWs });
      const seeded = await fs.readJSON(resolve(pkgWs, 'sdd/verify.json'));
      expect(seeded['apps/demo-api']).toEqual({ quick: ['pnpm run test'], full: ['pnpm run test'] });
      expect(seeded['libs/shared']).toBeUndefined();
      expect(run.stdout).toContain('– libs/shared: no directory of its own in a standalone repo');
      await fs.ensureDir(join(pkgWs, 'libs/shared'));
      await fs.writeJSON(join(pkgWs, 'libs/shared/package.json'), { name: '@n/shared', scripts: { start: 'x' } });
      const again = spawnSync('node', [resolve(pkgWs, 'sdd/scripts/sdd-verify.mjs'), '--init'], { encoding: 'utf-8', cwd: pkgWs });
      expect(again.stdout).toContain('– libs/shared: no lint, typecheck, test or build script in its package.json');
    } finally {
      rmSync(pkgWs, { recursive: true, force: true });
    }
  });
  describe('max workers', () => {
    const checkEnv = (cap: number) => `node -e "process.exit(process.env.SDD_MAX_WORKERS==='${cap}'&&process.env.NX_PARALLEL==='${cap}'?0:9)"`;
    const globalPath = () => resolve(ws, 'sdd/global.json');
    let originalGlobal: string;

    beforeEach(() => {
      originalGlobal = readFileSync(globalPath(), 'utf-8');
    });

    afterEach(() => writeFileSync(globalPath(), originalGlobal));

    const setConfigured = async (maxWorkers: number) => {
      const globalJson = JSON.parse(originalGlobal);
      await fs.writeJSON(globalPath(), { ...globalJson, verify: { max_workers: maxWorkers } });
    };

    it('uses the flag over global.json, hands the cap to the child env and saves it in the result', async () => {
      await setConfigured(5);
      await writeConfig({ quick: [checkEnv(2)] });
      const run = runVerify(['demo-api', 'quick', '--unit', 'TASK-001', '--maxWorkers', '2']);
      expect(run.status).toBe(0);
      expect(run.output).toContain('max workers: 2 (flag)');
      expect(readResult('TASK-001-quick.json')).toMatchObject({ max_workers: 2 });
    });

    it('accepts --max-workers=N and falls back to verify.max_workers, then to the CPU default', async () => {
      await writeConfig({ quick: [checkEnv(3)] });
      expect(runVerify(['demo-api', 'quick', '--max-workers=3']).status).toBe(0);
      await setConfigured(4);
      await writeConfig({ quick: [checkEnv(4)] });
      const configured = runVerify(['demo-api', 'quick']);
      expect(configured.status).toBe(0);
      expect(configured.output).toContain('max workers: 4 (global.json)');
      await fs.writeJSON(globalPath(), JSON.parse(originalGlobal));
      expect(runVerify(['demo-api', 'quick']).output).toMatch(/max workers: \d+ \(default\)/);
    });

    it('rewrites the placeholder in the command that runs', async () => {
      await writeConfig({ quick: ['node -e "0" --w={max_workers}'] });
      const run = runVerify(['demo-api', 'quick', '--unit', 'TASK-002', '--maxWorkers=2', '--json']);
      const commands = (JSON.parse(run.stdout) as VerifyResult).commands.map((entry) => entry.command);
      expect(commands).toEqual(['node -e "0" --w=2']);
    });

    it('warns once, listing the commands that cannot be limited', async () => {
      await writeConfig({ quick: ['node -e "0"', 'node -e "1"'] });
      const run = runVerify(['demo-api', 'quick', '--maxWorkers=2']);
      const warnings = run.output.split('\n').filter((line) => line.includes('max workers not applied'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('node -e "0"');
      expect(warnings[0]).toContain('add {max_workers} (e.g. --maxWorkers={max_workers})');
    });

    it('does not warn when every command is limited', async () => {
      await writeConfig({ quick: ['node -e "0" {max_workers}'] });
      expect(runVerify(['demo-api', 'quick', '--maxWorkers=2']).output).not.toContain('not applied');
    });

    it('reads SDD_MAX_WORKERS after the flag and notes an invalid one', async () => {
      await setConfigured(5);
      await writeConfig({ quick: [checkEnv(3)] });
      const fromEnv = runVerify(['demo-api', 'quick'], { SDD_MAX_WORKERS: '3' });
      expect(fromEnv.status).toBe(0);
      expect(fromEnv.output).toContain('max workers: 3 (SDD_MAX_WORKERS)');
      await writeConfig({ quick: [checkEnv(5)] });
      const invalid = runVerify(['demo-api', 'quick'], { SDD_MAX_WORKERS: 'many' });
      expect(invalid.status).toBe(0);
      expect(invalid.output).toContain('max workers: 5 (global.json)');
      expect(invalid.output).toContain('SDD_MAX_WORKERS="many" ignored');
    });

    it('keeps a smaller NX_PARALLEL the dev already set', async () => {
      await writeConfig({ quick: [`node -e "process.exit(process.env.NX_PARALLEL==='1'&&process.env.SDD_MAX_WORKERS==='4'?0:9)"`] });
      expect(runVerify(['demo-api', 'quick', '--maxWorkers=4'], { NX_PARALLEL: '1' }).status).toBe(0);
    });

    it('runs a piped command untouched and lists it as not limited', async () => {
      await writeConfig({ quick: ['node -e "0" | cat'] });
      const run = runVerify(['demo-api', 'quick', '--maxWorkers=2', '--json']);
      expect(run.status).toBe(0);
      expect((JSON.parse(run.stdout) as VerifyResult).commands[0].command).toBe('node -e "0" | cat');
    });

    it('--reuse matches a result taken with another cap and records the declared command', async () => {
      const fakeRunner = join(parent, 'bin');
      await fs.ensureDir(fakeRunner);
      writeFileSync(join(fakeRunner, 'vitest'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      const withRunner = { PATH: `${fakeRunner}:${process.env['PATH']}` };
      await writeConfig({ full: ['vitest run'] });
      expect(runVerify(['demo-api', 'full', '--unit', 'B-01', '--maxWorkers=8'], withRunner).status).toBe(0);
      const stored = JSON.parse(readFileSync(resultPath('B-01-full.json'), 'utf-8'));
      expect(stored.commands[0]).toMatchObject({ command: 'vitest run --maxWorkers=8', declared: 'vitest run' });
      const reused = runVerify(['demo-api', 'full', '--reuse', '--maxWorkers=2'], withRunner);
      expect(reused.status).toBe(0);
      expect(reused.output).toContain('reused');
    });

    it('rejects an invalid cap with exit 2', async () => {
      await writeConfig({ quick: ['node -e "0"'] });
      for (const bad of ['0', 'abc', '1.5']) expect(runVerify(['demo-api', 'quick', `--maxWorkers=${bad}`]).status).toBe(2);
    });
  });
});
