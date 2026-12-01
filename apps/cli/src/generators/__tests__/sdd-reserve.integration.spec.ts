import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resolve, join } from 'node:path';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';
import { createSpec } from '../spec.generator.js';

const REPO_ROOT = resolve(__dirname, '../../..');
const runAsync = promisify(execFile);

type Spec = { specId: string; folder: string };

describe.skipIf(process.platform === 'win32')('sdd-reserve.mjs (integration)', () => {
  let parent: string;
  let ws: string;
  let orders: Spec;
  let billing: Spec;

  const file = (name: string) => join(ws, 'sdd', name);
  const readJson = (name: string) => JSON.parse(readFileSync(file(name), 'utf-8'));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf-8' });

  const run = (script: string, args: string[], cwd = ws) => {
    const result = spawnSync('node', [join(cwd, 'sdd/scripts', script), ...args], { encoding: 'utf-8', cwd });
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  };
  const reserve = (...args: string[]) => run('sdd-reserve.mjs', args);
  const validate = () => run('validate-sdd.mjs', []);

  const endpoint = (id: string, spec: Spec) => ({
    id, method: 'GET', path: `/${id.toLowerCase()}`, module: 'orders', spec: spec.folder, status: 'defined',
    created_in_cycle: 1, updated_in_cycle: null, description: id, path_params: [], required_headers: [], request_body: {}, responses: {}, changelog: [],
  });
  const writeApi = (entries: { id: string; spec: Spec }[], key = 'apps/demo-api', root = ws) =>
    fs.writeJSONSync(join(root, 'sdd/api.json'), { [key]: { endpoints: entries.map((entry) => endpoint(entry.id, entry.spec)) } }, { spaces: 2 });
  const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `EP-${String(from + i).padStart(3, '0')}`);

  const linkAjv = async () => {
    await fs.ensureDir(resolve(ws, 'node_modules'));
    for (const dep of ['ajv', 'ajv-formats', 'fast-deep-equal', 'fast-uri', 'json-schema-traverse', 'require-from-string']) {
      const src = resolve(REPO_ROOT, 'node_modules', dep);
      if (fs.existsSync(src)) await fs.ensureSymlink(src, resolve(ws, 'node_modules', dep));
    }
  };

  beforeAll(async () => {
    parent = mkdtempSync(resolve(tmpdir(), 'harness-reserve-'));
    ws = join(parent, 'ws');
    await fs.ensureDir(ws);
    await generateSDD(ws, {
      projectName: 'reserve-proj', description: 'Workspace used to exercise sdd:reserve.', packageScope: '@reserve',
      apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
    }, { mergePackageJson: true });
    await linkAjv();
    orders = await createSpec(ws, { slug: 'orders', author: 'eburgos', app: 'apps/demo-api', title: 'Orders' });
    billing = await createSpec(ws, { slug: 'billing', author: 'eburgos', app: 'apps/demo-api', title: 'Billing' });
  });

  afterAll(() => rmSync(parent, { recursive: true, force: true }));

  beforeEach(() => {
    rmSync(file('reservations.json'), { force: true });
    rmSync(join(ws, 'apps/demo-api/migrations'), { recursive: true, force: true });
    writeApi([]);
  });

  it('without arguments prints the usage and exits 2; --help exits 0', () => {
    expect(reserve().status).toBe(2);
    const help = reserve('--help');
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('sdd:reserve');
  });

  it('reserves ids and a migration prefix for the app of the spec and creates reservations.json', () => {
    mkdirSync(join(ws, 'apps/demo-api/migrations'), { recursive: true });
    writeFileSync(join(ws, 'apps/demo-api/migrations/0042_init.sql'), '');
    const result = reserve('orders', '--ep', '3', '--comp', '2', '--migration');
    expect(result.status, result.output).toBe(0);
    expect(result.stdout).toContain('EP-001..EP-003');
    expect(result.stdout).toContain('COMP-001..COMP-002');
    expect(result.stdout).toContain('migration 0043');
    const doc = readJson('reservations.json');
    expect(doc.$schema).toBe('./schemas/reservations.schema.json');
    expect(doc.policy).toBe('warn');
    expect(doc.reservations).toEqual([
      expect.objectContaining({ spec: orders.specId, app: 'apps/demo-api', ep: { from: 1, to: 3 }, comp: { from: 1, to: 2 }, migration: '0043' }),
    ]);
    expect(readFileSync(file('reservations.json'), 'utf-8')).toBe(`${JSON.stringify(doc, null, 2)}\n`);
  });

  it('a second call for the same kind widens the held range, and grants nothing (exit 1) when it cannot', () => {
    reserve('orders', '--ep', '3', '--migration');
    const again = reserve('orders', '--ep', '2', '--json');
    expect(again.status, again.output).toBe(0);
    const out = JSON.parse(again.stdout);
    expect(out.reserved.ep).toEqual({ from: 4, to: 5 });
    expect(out.holds.ep).toEqual({ from: 1, to: 5 });
    expect(readJson('reservations.json').reservations[0].ep).toEqual({ from: 1, to: 5 });
    reserve('billing', '--ep', '1');
    const before = readFileSync(file('reservations.json'), 'utf-8');
    const blocked = reserve('orders', '--ep', '1');
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('nothing was written');
    const migration = reserve('orders', '--migration', '--json');
    expect(migration.status).toBe(1);
    expect(JSON.parse(migration.stdout)).toMatchObject({ ok: false, reserved: {}, already: { migration: '001' } });
    expect(readFileSync(file('reservations.json'), 'utf-8')).toBe(before);
  });

  it('widens around ids the spec already used before reserving, without warnings', () => {
    writeApi([{ id: 'EP-001', spec: orders }, { id: 'EP-002', spec: orders }]);
    expect(JSON.parse(reserve('orders', '--ep', '2', '--json').stdout).reserved.ep).toEqual({ from: 3, to: 4 });
    writeApi([{ id: 'EP-001', spec: orders }, { id: 'EP-002', spec: orders }, { id: 'EP-005', spec: orders }]);
    expect(JSON.parse(reserve('orders', '--ep', '2', '--json').stdout).holds.ep).toEqual({ from: 3, to: 6 });
    const result = validate();
    expect(result.status, result.output).toBe(0);
    expect(result.output).not.toContain('reservations.json');
  });

  it('never replaces an unreadable reservations.json', () => {
    reserve('orders', '--ep', '2');
    const broken = `${readFileSync(file('reservations.json'), 'utf-8')},\n`;
    writeFileSync(file('reservations.json'), broken);
    for (const args of [['billing', '--ep', '1'], ['release', 'orders'], ['prune']]) {
      const result = reserve(...args);
      expect(result.status, args.join(' ')).toBe(2);
      expect(result.stderr).toContain('cannot be parsed');
    }
    expect(readFileSync(file('reservations.json'), 'utf-8')).toBe(broken);
  });

  it('concurrent reserves get disjoint ranges and all of them are kept', async () => {
    const script = join(ws, 'sdd/scripts/sdd-reserve.mjs');
    await Promise.all([orders, billing, orders, billing].map((spec, n) => runAsync('node', [script, spec.specId, n < 2 ? '--comp' : '--ep', '3'], { cwd: ws })));
    const held = readJson('reservations.json').reservations;
    expect(held).toHaveLength(2);
    const ranges = held.flatMap((r: { comp?: object; ep?: object }) => [r.comp, r.ep]).filter(Boolean) as { from: number; to: number }[];
    expect(ranges).toHaveLength(4);
    for (const kind of ['ep', 'comp']) {
      const [a, b] = held.map((r: Record<string, { from: number; to: number }>) => r[kind]);
      expect(a.to < b.from || b.to < a.from, kind).toBe(true);
    }
  });

  it('treats ids still referenced by consumes as used', () => {
    writeApi([{ id: 'EP-001', spec: orders }, { id: 'EP-003', spec: orders }]);
    const original = readFileSync(file('components.json'), 'utf-8');
    fs.writeJSONSync(file('components.json'), { 'apps/web': { components: [{ id: 'COMP-001', spec: orders.folder, consumes: ['EP-002'] }] } });
    try {
      expect(JSON.parse(reserve('billing', '--ep', '1', '--json').stdout).reserved.ep).toEqual({ from: 4, to: 4 });
    } finally {
      writeFileSync(file('components.json'), original);
    }
  });

  it('keeps libs/x apart from apps/x', () => {
    reserve('orders', '--ep', '2', '--app', 'libs/demo-api');
    expect(JSON.parse(reserve('billing', '--ep', '1', '--json').stdout).reserved.ep).toEqual({ from: 1, to: 1 });
  });

  it('takes the migration prefix from the migration folders of the app only', () => {
    mkdirSync(join(ws, 'apps/worker/migrations'), { recursive: true });
    mkdirSync(join(ws, 'apps/worker/docs/migrations'), { recursive: true });
    mkdirSync(join(ws, 'apps/demo-api/prisma/migrations/20240101120000_init'), { recursive: true });
    mkdirSync(join(ws, 'apps/flyway/src/main/resources/db/migration'), { recursive: true });
    writeFileSync(join(ws, 'apps/worker/migrations/001_a.sql'), '');
    writeFileSync(join(ws, 'apps/worker/migrations/2023-notes.md'), '');
    writeFileSync(join(ws, 'apps/worker/docs/migrations/2024-guide.sql'), '');
    writeFileSync(join(ws, 'apps/flyway/src/main/resources/db/migration/V1__init.sql'), '');
    writeFileSync(join(ws, 'apps/flyway/src/main/resources/db/migration/V2__orders.sql'), '');
    try {
      expect(JSON.parse(reserve('orders', '--migration', '--app', 'apps/worker', '--json').stdout).reserved.migration).toBe('002');
      expect(JSON.parse(reserve('billing', '--migration', '--app', 'flyway', '--json').stdout).reserved.migration).toBe('3');
    } finally {
      for (const app of ['worker', 'flyway']) rmSync(join(ws, 'apps', app), { recursive: true, force: true });
      rmSync(join(ws, 'apps/demo-api/prisma'), { recursive: true, force: true });
    }
  });

  it('preserves the indentation and line endings of reservations.json', () => {
    writeFileSync(file('reservations.json'), JSON.stringify({ policy: 'warn', reservations: [] }, null, 4).replace(/\n/g, '\r\n') + '\r\n');
    expect(reserve('orders', '--ep', '1').status).toBe(0);
    const text = readFileSync(file('reservations.json'), 'utf-8');
    expect(text).toContain('\r\n    "reservations": [');
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('never reads an option value as another option', () => {
    const result = reserve('orders', '--app', '--json', '--ep', '1');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('invalid app-key "--json"');
  });

  it('two specs never receive the same ids and the second one starts after the first', () => {
    reserve('orders', '--ep', '3');
    const second = reserve('billing', '--ep', '2', '--json');
    expect(JSON.parse(second.stdout).reserved.ep).toEqual({ from: 4, to: 5 });
  });

  it('fills the gaps of the registry before growing and ignores the app-key prefix', () => {
    writeApi([{ id: 'EP-001', spec: orders }, { id: 'EP-002', spec: orders }, { id: 'EP-005', spec: orders }], 'demo-api');
    expect(JSON.parse(reserve('billing', '--ep', '2', '--json').stdout).reserved.ep).toEqual({ from: 3, to: 4 });
    expect(JSON.parse(reserve('orders', '--ep', '2', '--json').stdout).reserved.ep).toEqual({ from: 6, to: 7 });
  });

  it('moves from 3 to 4 digits after EP-999', () => {
    writeApi(ids(1, 999).map((id) => ({ id, spec: orders })));
    const result = reserve('billing', '--ep', '2');
    expect(result.status, result.output).toBe(0);
    expect(result.stdout).toContain('EP-1000..EP-1001');
  });

  it('does not hand out ids once EP-9999 is exhausted', () => {
    writeApi([{ id: 'EP-9999', spec: orders }]);
    mkdirSync(join(ws, 'sdd'), { recursive: true });
    fs.writeJSONSync(file('reservations.json'), {
      policy: 'warn',
      reservations: [{ spec: billing.specId, app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 1, to: 9998 } }],
    });
    const result = reserve('orders', '--ep', '1');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('9999');
  });

  it('continues timestamp migrations from the current time', () => {
    mkdirSync(join(ws, 'apps/demo-api/migrations/20240101120000_init'), { recursive: true });
    const result = reserve('orders', '--migration', '--json');
    const prefix = JSON.parse(result.stdout).reserved.migration as string;
    expect(prefix).toMatch(/^\d{14}$/);
    expect(prefix > '20240101120000').toBe(true);
  });

  it('rejects unknown specs, missing kinds and bad numbers with exit 2', () => {
    expect(reserve('nope', '--ep', '1').status).toBe(2);
    expect(reserve('orders').status).toBe(2);
    expect(reserve('orders', '--ep', '0').status).toBe(2);
    expect(reserve('orders', '--wat').status).toBe(2);
  });

  it('release drops the reservations of a spec and prune the ones of closed or unknown specs', () => {
    reserve('orders', '--ep', '2');
    reserve('billing', '--ep', '2');
    const released = reserve('release', 'orders');
    expect(released.status).toBe(0);
    expect(readJson('reservations.json').reservations.map((r: { spec: string }) => r.spec)).toEqual([billing.specId]);

    const doc = readJson('reservations.json');
    doc.reservations.push({ spec: 'spec-ghost-009-gone', app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 10, to: 11 } });
    fs.writeJSONSync(file('reservations.json'), doc);
    const index = readJson('specs/index.json');
    index.specs.find((s: { id: string }) => s.id === billing.specId).status = 'completed';
    fs.writeJSONSync(file('specs/index.json'), index);
    const pruned = reserve('prune');
    expect(pruned.status).toBe(0);
    expect(pruned.stdout).toContain('pruned 2');
    expect(readJson('reservations.json').reservations).toEqual([]);
    index.specs.find((s: { id: string }) => s.id === billing.specId).status = 'draft';
    fs.writeJSONSync(file('specs/index.json'), index);
  });

  it('list shows the reservations with the status of their spec', () => {
    reserve('orders', '--ep', '2', '--migration');
    const out = JSON.parse(reserve('list', '--json').stdout);
    expect(out.reservations).toHaveLength(1);
    expect(out.reservations[0]).toMatchObject({ spec: orders.specId, status: 'draft' });
    expect(reserve('list').stdout).toContain('EP-001..EP-002');
  });

  describe('sdd:validate', () => {
    it('stays green and silent without reservations.json', () => {
      const result = validate();
      expect(result.status, result.output).toBe(0);
      expect(result.output).not.toContain('reservation');
    });

    it('accepts ids inside the own reservation', () => {
      reserve('orders', '--ep', '3');
      writeApi([{ id: 'EP-002', spec: orders }]);
      const result = validate();
      expect(result.status, result.output).toBe(0);
      expect(result.output).not.toContain('reservations.json');
    });

    it('warns about ids inside another open spec reservation, not about ids the spec used outside its own', () => {
      reserve('orders', '--ep', '3');
      writeApi([{ id: 'EP-001', spec: billing }, { id: 'EP-009', spec: orders }]);
      const result = validate();
      expect(result.status, result.output).toBe(0);
      expect(result.output).toContain('reservations.json');
      expect(result.output).toContain(`reserved for ${orders.specId}`);
      expect(result.output).not.toContain('EP-009');
    });

    it('fails with policy "error"', () => {
      reserve('orders', '--ep', '3');
      const doc = readJson('reservations.json');
      fs.writeJSONSync(file('reservations.json'), { ...doc, policy: 'error' }, { spaces: 2 });
      writeApi([{ id: 'EP-002', spec: billing }]);
      const result = validate();
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('reservations.json');
    });

    it('rejects a reservations.json that does not match its schema', () => {
      fs.writeJSONSync(file('reservations.json'), { policy: 'loud', reservations: [] });
      const result = validate();
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('reservations.json');
    });

    it('reports overlapping reservations and a single notice for closed ones', () => {
      fs.writeJSONSync(file('reservations.json'), {
        policy: 'warn',
        reservations: [
          { spec: orders.specId, app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 1, to: 5 } },
          { spec: billing.specId, app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 5, to: 6 } },
          { spec: 'spec-ghost-009-gone', app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 10, to: 11 } },
          { spec: 'spec-ghost-010-gone', app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 12, to: 13 } },
        ],
      });
      const result = validate();
      expect(result.status, result.output).toBe(0);
      expect(result.output).toContain('overlapping reservations');
      expect(result.output.match(/sdd:reserve prune/g)).toHaveLength(1);
      expect(result.output).toContain('2 reservation(s) of closed or unknown specs');
    });
  });

  describe('other worktrees', () => {
    let linked: string;

    beforeAll(() => {
      git(ws, 'init', '-q');
      git(ws, 'config', 'user.email', 't@t.t');
      git(ws, 'config', 'user.name', 't');
      fs.writeFileSync(join(ws, '.gitignore'), 'node_modules\n');
      git(ws, 'add', '-A');
      git(ws, 'commit', '-q', '-m', 'base');
      linked = join(parent, 'linked');
      git(ws, 'worktree', 'add', '-q', '-b', 'other', linked);
    });

    it('does not reuse ids used or reserved in a sibling worktree', () => {
      writeApi([{ id: 'EP-001', spec: orders }], 'apps/demo-api', linked);
      fs.writeJSONSync(join(linked, 'sdd/reservations.json'), {
        policy: 'warn',
        reservations: [{ spec: billing.specId, app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 2, to: 3 }, migration: '0050' }],
      });
      const result = reserve('orders', '--ep', '2', '--migration', '--json');
      expect(result.status, result.output).toBe(0);
      const out = JSON.parse(result.stdout);
      expect(out.reserved.ep).toEqual({ from: 4, to: 5 });
      expect(out.reserved.migration).toBe('0051');
      expect(existsSync(join(linked, 'sdd/reservations.json'))).toBe(true);
    });

    it('finds the kit at the same relative path in every worktree when it lives in a subfolder', () => {
      const mono = join(parent, 'mono');
      const kit = join(mono, 'tools-kit');
      fs.copySync(join(ws, 'sdd'), join(kit, 'sdd'));
      rmSync(join(kit, 'sdd/reservations.json'), { force: true });
      git(mono, 'init', '-q');
      git(mono, 'config', 'user.email', 't@t.t');
      git(mono, 'config', 'user.name', 't');
      git(mono, 'add', '-A');
      git(mono, 'commit', '-q', '-m', 'base');
      const monoLinked = join(parent, 'mono-linked');
      git(mono, 'worktree', 'add', '-q', '-b', 'other', monoLinked);
      fs.writeJSONSync(join(monoLinked, 'tools-kit/sdd/reservations.json'), {
        policy: 'warn',
        reservations: [{ spec: billing.specId, app: 'apps/demo-api', created_at: '2026-12-01', ep: { from: 1, to: 2 } }],
      });
      const result = run('sdd-reserve.mjs', ['orders', '--ep', '1', '--json'], kit);
      expect(result.status, result.output).toBe(0);
      expect(JSON.parse(result.stdout).reserved.ep).toEqual({ from: 3, to: 3 });
    });

    it('ignores unreadable registries of a sibling worktree', () => {
      fs.writeFileSync(join(linked, 'sdd/api.json'), '{ not json');
      fs.writeFileSync(join(linked, 'sdd/reservations.json'), '{ not json');
      const result = reserve('orders', '--ep', '1', '--json');
      expect(result.status, result.output).toBe(0);
      expect(JSON.parse(result.stdout).reserved.ep).toEqual({ from: 1, to: 1 });
    });
  });
});
