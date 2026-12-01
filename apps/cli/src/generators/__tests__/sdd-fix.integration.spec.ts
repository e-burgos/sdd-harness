import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resolve, join } from 'node:path';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';
import { createSpec } from '../spec.generator.js';

const REPO_ROOT = resolve(__dirname, '../../..');
const identity = ['--model', 'claude/sonnet', '--effort', 'medium', '--agent', 'implementor-back'];
const bareGit = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const gitUser = (key: string, value: string) => ({ ...bareGit, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: key, GIT_CONFIG_VALUE_0: value });
const isolatedGit = gitUser('github.user', 'eburgos');
const runAsync = promisify(execFile);

type Fix = {
  id: string;
  author: string;
  spec_id: string | null;
  fix_document: string;
  related_modules: string[];
  affected_files: string[];
  resolved_at: string | null;
  status: string;
  usage: Record<string, unknown>;
  created_at: string;
  description: string;
  justification: string;
};

describe.skipIf(process.platform === 'win32')('sdd-fix.mjs (integration)', () => {
  let ws: string;
  let orders: { specId: string; folder: string };
  let legacy: { specId: string; folder: string };

  const file = (name: string) => join(ws, 'sdd', name);
  const fixes = (): Fix[] => JSON.parse(readFileSync(file('fixes.json'), 'utf-8')).fixes;
  const git = (...args: string[]) => execFileSync('git', ['-C', ws, ...args], { encoding: 'utf-8', env: isolatedGit });

  const run = (script: string, args: string[], env: NodeJS.ProcessEnv = isolatedGit) => {
    const result = spawnSync('node', [join(ws, 'sdd/scripts', script), ...args], { encoding: 'utf-8', cwd: ws, env });
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  };
  const fix = (...args: string[]) => run('sdd-fix.mjs', args);
  const open = (spec: string, title: string, ...extra: string[]) => fix(spec, title, '--type', 'BUGFIX', '--severity', 'high', ...extra);
  const close = (id: string, ...extra: string[]) => fix('close', id, '--files', 'src/a.ts,src/b.ts', '--tokens', '1000', ...identity, ...extra);
  const validate = () => run('validate-sdd.mjs', []);

  const linkAjv = async () => {
    await fs.ensureDir(resolve(ws, 'node_modules'));
    for (const dep of ['ajv', 'ajv-formats', 'fast-deep-equal', 'fast-uri', 'json-schema-traverse', 'require-from-string']) {
      const src = resolve(REPO_ROOT, 'node_modules', dep);
      if (fs.existsSync(src)) await fs.ensureSymlink(src, resolve(ws, 'node_modules', dep));
    }
  };

  beforeAll(async () => {
    ws = mkdtempSync(resolve(tmpdir(), 'harness-fix-'));
    await generateSDD(ws, {
      projectName: 'fix-proj', description: 'Workspace used to exercise sdd:fix.', packageScope: '@fix',
      apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
    }, { mergePackageJson: true });
    await linkAjv();
    orders = await createSpec(ws, { slug: 'orders', author: 'eburgos', app: 'apps/demo-api', title: 'Orders' });
    legacy = await createSpec(ws, { slug: 'legacy', author: 'eburgos', app: 'apps/demo-api', title: 'Legacy' });
    const index = await fs.readJSON(file('specs/index.json'));
    const entry = index.specs.find((s: { id: string }) => s.id === legacy.specId);
    Object.assign(entry, { status: 'completed', completed_at: '2026-11-01' });
    await fs.writeJSON(file('specs/index.json'), index, { spaces: 2 });
    const global = await fs.readJSON(file('global.json'));
    const module = global.pending_modules.find((m: { spec: string }) => m.spec === legacy.specId);
    global.pending_modules = global.pending_modules.filter((m: { spec: string }) => m.spec !== legacy.specId);
    global.completed_modules.push({ ...module, completed_at: '2026-11-01' });
    await fs.writeJSON(file('global.json'), global, { spaces: 2 });
  });

  afterAll(() => rmSync(ws, { recursive: true, force: true }));

  beforeEach(async () => {
    await fs.writeJSON(file('fixes.json'), { $schema: './schemas/fixes.schema.json', fixes: [] });
    await fs.remove(file('fixes'));
    await fs.remove(join(ws, orders.folder, 'fixes'));
    await fs.ensureDir(join(ws, orders.folder, 'fixes'));
    await fs.remove(join(ws, legacy.folder, 'fixes'));
  });

  it('prints the usage with --help (0) and with no arguments (2)', () => {
    expect(fix('--help').status).toBe(0);
    expect(fix('--help').stdout).toContain('sdd:fix close');
    expect(fix().status).toBe(2);
  });

  it('opens a repo-level fix with every required field, a document and the SDD-BIND marker', () => {
    const result = open('-', 'Null guard in the parser', '--author', 'eburgos');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Opened FIX-eburgos-001');
    expect(result.stdout).toContain(`SDD-BIND fix=FIX-eburgos-001 worktree=${encodeURIComponent(realpathSync(ws))}`);
    const [entry] = fixes();
    expect(entry).toMatchObject({
      id: 'FIX-eburgos-001', author: 'eburgos', spec_id: null, fix_document: 'sdd/fixes/fix-eburgos-001.md',
      type: 'BUGFIX', severity: 'high', resolved_at: null, title: 'Null guard in the parser', estimation_hours: 1,
      description: 'Null guard in the parser', related_modules: [], affected_files: [], test_reference: null, status: 'in-progress', cycle: null,
    });
    expect(entry.created_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(entry.justification).toBeTruthy();
    const doc = readFileSync(file('fixes/fix-eburgos-001.md'), 'utf-8');
    expect(doc).toContain('# FIX-eburgos-001 — Null guard in the parser');
    expect(doc).toContain('## Problema');
    expect(doc).toContain('### Archivos modificados');
    expect(readFileSync(file('fixes.json'), 'utf-8')).toBe(`${JSON.stringify(JSON.parse(readFileSync(file('fixes.json'), 'utf-8')), null, 2)}\n`);
    const validation = validate();
    expect(validation.status, validation.output).toBe(0);
  });

  it('sdd:use accepts the open fix', () => {
    open('-', 'Null guard', '--author', 'eburgos');
    const use = run('sdd-use.mjs', ['FIX-eburgos-001', '--json']);
    expect(use.status, use.output).toBe(0);
    expect(JSON.parse(use.stdout).unit).toEqual({ kind: 'fix', fix: 'FIX-eburgos-001' });
  });

  it('opens fixes on a spec, taking the next sequence each time and the module of the spec', () => {
    const first = open('orders', 'First');
    expect(first.status, first.output).toBe(0);
    const second = open(orders.specId, 'Second', '--hours', '2.5', '--description', 'Long text', '--justification', 'Why', '--cycle', '1');
    expect(second.status, second.output).toBe(0);
    const [a, b] = fixes();
    expect(a.id).toBe('FIX-eburgos-001-001');
    expect(a.spec_id).toBe(orders.specId);
    expect(a.fix_document).toBe(`${orders.folder}/fixes/fix-eburgos-001-001.md`);
    expect(a.related_modules).toEqual(['orders']);
    expect(b).toMatchObject({ id: 'FIX-eburgos-001-002', estimation_hours: 2.5, description: 'Long text', justification: 'Why', cycle: 'cycle-01' });
    expect(existsSync(join(ws, b.fix_document))).toBe(true);
    const validation = validate();
    expect(validation.status, validation.output).toBe(0);
  });

  it('works on a closed spec and leaves validation green', () => {
    const ok = fix('legacy', 'Late regression', '--type', 'HOTFIX', '--severity', 'critical');
    expect(ok.status, ok.output).toBe(0);
    expect(fixes()[0]).toMatchObject({ spec_id: legacy.specId, status: 'in-progress', type: 'HOTFIX' });
    const validation = validate();
    expect(validation.status, validation.output).toBe(0);
    expect(run('sdd-use.mjs', [fixes()[0].id]).status).toBe(0);
  });

  it('takes the author from --author, then github.user, then the slug of user.name, never from the spec or the last fix', () => {
    const args = ['--type', 'FIX', '--severity', 'low'];
    expect(run('sdd-fix.mjs', ['orders', 'Explicit', ...args, '--author', 'Ana'], gitUser('github.user', 'gh-dev')).status).toBe(0);
    expect(fixes()[0].id).toBe('FIX-ana-001-001');
    expect(run('sdd-fix.mjs', ['orders', 'GitHub user', ...args], gitUser('github.user', 'gh-dev')).status).toBe(0);
    expect(fixes()[1].id).toBe('FIX-gh-dev-001-001');
    const named = run('sdd-fix.mjs', ['orders', 'User name', ...args], gitUser('user.name', 'María José Pérez'));
    expect(named.status, named.output).toBe(0);
    expect(fixes()[2].author).toBe('mar-a-jos-p-rez');
    const none = run('sdd-fix.mjs', ['orders', 'Nobody', ...args], bareGit);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain('user.name');
    expect(fixes()).toHaveLength(3);
    expect(run('sdd-fix.mjs', ['orders', 'Bad author', ...args, '--author', '!!!']).status).toBe(2);
  });

  it('never replaces an unreadable fixes.json and never overwrites an existing fix document', () => {
    expect(open('-', 'First', '--author', 'dev').status).toBe(0);
    expect(open('-', 'Second', '--author', 'dev').status).toBe(0);
    const broken = `${readFileSync(file('fixes.json'), 'utf-8')},\n`;
    writeFileSync(file('fixes.json'), broken);
    const third = open('-', 'Third', '--author', 'dev');
    expect(third.status).toBe(2);
    expect(third.stderr).toContain('cannot be parsed');
    expect(readFileSync(file('fixes.json'), 'utf-8')).toBe(broken);
    expect(existsSync(file('fixes/fix-dev-003.md'))).toBe(false);
    fs.writeJSONSync(file('fixes.json'), { fixes: [] });
    const clash = open('-', 'Recycled id', '--author', 'dev');
    expect(clash.status).toBe(2);
    expect(clash.stderr).toContain('already exists');
    expect(readFileSync(file('fixes/fix-dev-001.md'), 'utf-8')).toContain('First');
    expect(fixes()).toEqual([]);
  });

  it('gives four concurrent opens four distinct ids and four entries', async () => {
    const script = join(ws, 'sdd/scripts/sdd-fix.mjs');
    const opens = [1, 2, 3, 4].map((n) => runAsync('node', [script, 'orders', `Race ${n}`, '--type', 'FIX', '--severity', 'low'], { cwd: ws, env: isolatedGit }));
    await Promise.all(opens);
    const ids = fixes().map((entry) => entry.id).sort();
    expect(ids).toEqual(['FIX-eburgos-001-001', 'FIX-eburgos-001-002', 'FIX-eburgos-001-003', 'FIX-eburgos-001-004']);
  });

  it('keeps counting after -999 with 4 digits, each id unique and valid for the schema', () => {
    const seeded = { id: 'FIX-dev-999', author: 'dev', spec_id: null, fix_document: 'sdd/fixes/fix-dev-999.md' };
    fs.writeJSONSync(file('fixes.json'), { fixes: [seeded] });
    expect(open('-', 'One thousand', '--author', 'dev').status).toBe(0);
    expect(open('-', 'One thousand one', '--author', 'dev').status).toBe(0);
    expect(fixes().map((entry) => entry.id)).toEqual(['FIX-dev-999', 'FIX-dev-1000', 'FIX-dev-1001']);
    const schema = JSON.parse(readFileSync(file('schemas/fixes.schema.json'), 'utf-8'));
    const pattern = new RegExp(schema.definitions.FixEntry.properties.id.pattern);
    expect(pattern.test('FIX-dev-1001')).toBe(true);
    expect(pattern.test('FIX-dev-001-1000')).toBe(true);
  });

  it('reads values as values: inline --flag=value, values that look like options and a literal --json', () => {
    const inline = open('-', 'Inline', '--author=dev', '--description=--type=HOTFIX', '--justification=--severity=critical');
    expect(inline.status, inline.output).toBe(0);
    expect(fixes()[0]).toMatchObject({ type: 'BUGFIX', severity: 'high', description: '--type=HOTFIX', justification: '--severity=critical' });
    const spaced = open('-', 'Spaced', '--author', 'dev', '--description', '--json');
    expect(spaced.status, spaced.output).toBe(0);
    expect(spaced.stdout).toContain('Opened FIX-dev-002');
    expect(fixes()[1].description).toBe('--json');
  });

  it('preserves the indentation and line endings of fixes.json', () => {
    writeFileSync(file('fixes.json'), JSON.stringify({ $schema: './schemas/fixes.schema.json', fixes: [] }, null, 4).replace(/\n/g, '\r\n') + '\r\n');
    expect(open('-', 'Format', '--author', 'dev').status).toBe(0);
    const text = readFileSync(file('fixes.json'), 'utf-8');
    expect(text).toContain('\r\n    "fixes": [');
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('with --json prints the SDD-BIND marker alone on stderr', () => {
    const result = open('-', 'Json', '--author', 'dev', '--json');
    expect(result.status, result.output).toBe(0);
    expect(JSON.parse(result.stdout).fix.id).toBe('FIX-dev-001');
    expect(result.stderr).toMatch(/^SDD-BIND fix=FIX-dev-001 worktree=/m);
  });

  it('rejects bad input with exit 2 and touches nothing', () => {
    const bad = [
      ['orders', 'x', '--severity', 'high'],
      ['orders', 'x', '--type', 'NOPE', '--severity', 'high'],
      ['orders', 'x', '--type', 'FIX', '--severity', 'urgent'],
      ['orders', 'y'.repeat(121), '--type', 'FIX', '--severity', 'low'],
      ['nope', 'x', '--type', 'FIX', '--severity', 'low'],
      ['-', 'x', '--type', 'FIX', '--severity', 'low', '--cycle', 'cycle-01'],
      ['orders', 'x', '--type', 'FIX', '--severity', 'low', '--hours', '-1'],
      ['orders', 'x', '--type', 'FIX', '--severity', 'low', '--wat'],
      ['orders'],
    ];
    for (const args of bad) expect(fix(...args).status, args.join(' ')).toBe(2);
    expect(fixes()).toEqual([]);
  });

  describe('close', () => {
    it('marks the fix implemented with usage, files, test reference and a filled document, and validates', () => {
      open('orders', 'Close me');
      const result = close('FIX-eburgos-001-001', '--test', 'src/a.spec.ts#case');
      expect(result.status, result.output).toBe(0);
      expect(result.stdout).toContain('FIX-eburgos-001-001 implemented');
      expect(result.stdout).toContain('validate OK');
      const [entry] = fixes();
      expect(entry).toMatchObject({ status: 'implemented', affected_files: ['src/a.ts', 'src/b.ts'], test_reference: 'src/a.spec.ts#case' });
      expect(entry.resolved_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.usage).toMatchObject({ provider_model: 'claude/sonnet', effort: 'medium', agent: 'implementor-back', tokens_total: 1000, approx: false, source: 'agent-usage-notification' });
      const doc = readFileSync(join(ws, entry.fix_document), 'utf-8');
      expect(doc).toContain('- `src/a.ts`');
      expect(doc).toContain('- `src/b.ts`');
      expect(doc).not.toContain('pending');
      expect(validate().status).toBe(0);
    });

    it('accepts the split token counts, an estimate and --duration', () => {
      open('-', 'Estimated', '--author', 'eburgos');
      const result = fix('close', 'FIX-eburgos-001', '--files', 'x.ts', '--tokens-in', '800', '--tokens-out', '200', ...identity, '--approx', '--duration', '12');
      expect(result.status, result.output).toBe(0);
      expect(fixes()[0].usage).toMatchObject({ tokens_in: 800, tokens_out: 200, approx: true, source: 'declared-estimate', duration_minutes: 12 });
    });

    it('takes the files of a commit and merges them with the ones already recorded', () => {
      git('init', '-q');
      git('config', 'user.email', 't@t.t');
      git('config', 'user.name', 't');
      fs.outputFileSync(join(ws, 'src/c.ts'), 'export const c = 1;\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'base');
      open('-', 'From a commit', '--author', 'eburgos');
      const result = fix('close', 'FIX-eburgos-001', '--commit', 'HEAD', '--tokens', '10', ...identity);
      expect(result.status, result.output).toBe(0);
      const files = fixes()[0].affected_files;
      expect(files).toContain('src/c.ts');
      expect(files.some((name) => name.startsWith('sdd/'))).toBe(false);
      expect(fix('close', 'FIX-eburgos-001', '--commit', 'deadbeef', '--tokens', '10', ...identity).status).toBe(2);
    });

    it('rejects a commit that only touches sdd/ instead of closing with zero files', () => {
      if (!existsSync(join(ws, '.git'))) {
        git('init', '-q');
        git('config', 'user.email', 't@t.t');
        git('config', 'user.name', 't');
      }
      open('-', 'Only sdd', '--author', 'eburgos');
      git('add', '-A');
      git('commit', '-q', '-m', 'sdd only');
      const before = readFileSync(file('fixes.json'), 'utf-8');
      const result = fix('close', 'FIX-eburgos-001', '--commit', 'HEAD', '--tokens', '10', ...identity);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('only touch sdd/');
      expect(readFileSync(file('fixes.json'), 'utf-8')).toBe(before);
    });

    it('exits 2 and leaves everything untouched for an unknown or already closed fix', () => {
      open('orders', 'Once');
      expect(close('FIX-eburgos-001-001').status).toBe(0);
      const before = readFileSync(file('fixes.json'), 'utf-8');
      const again = close('FIX-eburgos-001-001');
      expect(again.status).toBe(2);
      expect(again.stderr).toContain('implemented');
      const unknown = close('FIX-eburgos-009');
      expect(unknown.status).toBe(2);
      expect(readFileSync(file('fixes.json'), 'utf-8')).toBe(before);
    });

    it('requires the same usage identity as sdd:task done', () => {
      open('orders', 'Needs usage');
      const before = readFileSync(file('fixes.json'), 'utf-8');
      for (const args of [
        ['close', 'FIX-eburgos-001-001', '--files', 'a.ts', '--tokens', '10'],
        ['close', 'FIX-eburgos-001-001', '--tokens', '10', ...identity],
        ['close', 'FIX-eburgos-001-001', '--files', 'a.ts', ...identity],
        ['close', 'FIX-eburgos-001-001', '--files', 'a.ts', '--tokens', '10', '--model', 'gpt-4', '--effort', 'low', '--agent', 'custom'],
        ['close'],
      ]) {
        expect(fix(...args).status, args.join(' ')).toBe(2);
      }
      expect(readFileSync(file('fixes.json'), 'utf-8')).toBe(before);
    });

    it('exits 1 when validation is red after the write', () => {
      open('orders', 'Red after close');
      writeFileSync(file('pricing.json'), '{ "not": "valid" ');
      const result = close('FIX-eburgos-001-001');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('validation is red');
      expect(fixes()[0].status).toBe('implemented');
      rmSync(file('pricing.json'), { force: true });
    });
  });
});
