import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resolve, join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';
import { createSpec } from '../spec.generator.js';

const REPO_ROOT = resolve(__dirname, '../../..');

type Doc = Record<string, unknown>;

describe.skipIf(process.platform === 'win32')('validate-sdd.mjs permanent warnings and format (integration)', () => {
  let ws: string;
  let specId: string;
  let cycleDir: string;
  let tasksFile: string;
  let cycleFile: string;

  const run = (script: string, args: string[] = []) => {
    const out = spawnSync('node', [resolve(ws, 'sdd/scripts', script), ...args], { encoding: 'utf-8', cwd: ws });
    const output = `${out.stdout ?? ''}${out.stderr ?? ''}`;
    return { status: out.status, output, warnings: output.split('\n').filter((line) => line.includes('⚠')) };
  };
  const validate = (...args: string[]) => run('validate-sdd.mjs', args);
  const rebuild = () => run('rebuild-tasks-index.mjs');

  const task = (id: string, points: number): Doc => ({
    id, title: `title ${id}`, user_stories: [], estimation_hours: 1, story_points: points, depends_on: [], status: 'done', files: [],
  });

  const cycle = (extra: Doc = {}): Doc => ({
    $schema: '../../../../schemas/cycle.schema.json', cycle: 1, module: 'orders', spec: specId, apps: ['apps/demo-api'], flow: 'lite',
    status: 'in-progress', started_at: '2026-09-08', completed_at: null, documents: {}, artifacts: [],
    metrics: { tasks_total: 0, tasks_completed: 0, story_points: 0, files_created: [], files_modified: [], files_deleted: [], usage: { tokens_in: 0, tokens_out: 0, by_agent: [] } },
    tables_created: [], endpoints_implemented: [], components_created: [], issues_found: [], reviewer_report: null, ...extra,
  });

  const writeCycle = (extra: Doc = {}) => writeFileSync(cycleFile, `${JSON.stringify(cycle(extra), null, 2)}\n`);
  const writePlan = (text: string) => writeFileSync(join(cycleDir, 'plan.md'), text);
  const lineAbout = (result: { warnings: string[] }, text: string) => result.warnings.filter((line) => line.includes(text));

  const writeTasks = (tasks: Doc[], batches: Doc[] = []) =>
    writeFileSync(tasksFile, `${JSON.stringify({
      $schema: '../../../../schemas/cycle-tasks.schema.json', spec: specId, cycle: 1, module: 'orders', apps: ['apps/demo-api'], flow: 'lite',
      user_stories_generated: false, prerequisites: { tasks_generated: true }, tasks, ...(batches.length ? { batches } : {}),
    }, null, 2)}\n`);

  beforeAll(async () => {
    ws = mkdtempSync(resolve(tmpdir(), 'harness-validate-noise-'));
    await generateSDD(ws, {
      projectName: 'noise-proj', description: 'Workspace used to exercise the permanent warnings.', packageScope: '@noise',
      apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
    }, { mergePackageJson: true });
    await fs.ensureDir(resolve(ws, 'node_modules'));
    for (const dep of ['ajv', 'ajv-formats', 'fast-deep-equal', 'fast-uri', 'json-schema-traverse', 'require-from-string']) {
      const src = resolve(REPO_ROOT, 'node_modules', dep);
      if (fs.existsSync(src)) await fs.ensureSymlink(src, resolve(ws, 'node_modules', dep));
    }
    const created = await createSpec(ws, { slug: 'orders', author: 'eburgos', app: 'apps/demo-api', title: 'Orders' });
    specId = created.specId;
    cycleDir = resolve(ws, created.folder, 'cycles', 'cycle-01');
    await fs.ensureDir(cycleDir);
    tasksFile = join(cycleDir, 'tasks.json');
    cycleFile = join(cycleDir, 'cycle.json');
    await fs.writeJSON(resolve(ws, 'sdd/verify.json'), { $schema: './schemas/verify.schema.json', 'apps/demo-api': { quick: ['true'] } });
    rmSync(resolve(ws, 'sdd/packs.json'), { force: true });
  });

  afterAll(() => rmSync(ws, { recursive: true, force: true }));

  beforeEach(() => {
    writeCycle();
    writeTasks([task('TASK-001', 3)]);
    writePlan('# plan\n');
    rebuild();
    run('sdd-format.mjs');
  });

  describe('lite cycle growth', () => {
    const completedWithGrowth = () => writeCycle({ status: 'completed', completed_at: '2026-09-09', tables_created: ['orders'], endpoints_implemented: ['EP-001'] });

    it('still warns when the plan has no technical decisions section', () => {
      completedWithGrowth();
      expect(lineAbout(validate(), 'flow: lite created 1 table(s) / 1 endpoint(s)')).toHaveLength(1);
    });

    it('still warns when the section is empty or mentions neither table nor endpoint', () => {
      completedWithGrowth();
      writePlan('# plan\n\n## Decisiones técnicas\n\n## Next\ntext about orders EP-001\n');
      expect(lineAbout(validate(), 'flow: lite created')).toHaveLength(1);
      writePlan('# plan\n\n## Decisiones técnicas\nNothing relevant here.\n');
      expect(lineAbout(validate(), 'flow: lite created')).toHaveLength(1);
    });

    it.each([
      ['## Decisiones técnicas', 'Se crea la tabla orders, expuesta por EP-001.'],
      ['## decisiones tecnicas'.replace('tecnicas', 'técnicas') + ' del ciclo', 'Expone EP-001 sobre orders.'],
      ['### Technical decisions (final)', 'Table ORDERS holds them; EP-001 reads it.'],
      ['## 3. Decisiones técnicas', 'Tabla orders y EP-001.'],
      ['## 2.1 Technical decisions', '### Data\nTable orders.\n### API\nEP-001.'],
    ])('stays quiet when "%s" justifies the growth', (heading, body) => {
      completedWithGrowth();
      writePlan(`# plan\n\n${heading}\n${body}\n\n## Tasks\n`);
      expect(lineAbout(validate(), 'flow: lite created')).toHaveLength(0);
    });

    it.each([
      ['names one table of three', { tables_created: ['orders', 'payments', 'refunds'], endpoints_implemented: [] }, 'Tabla orders.'],
      ['names EP-0012 for EP-001', { tables_created: [], endpoints_implemented: ['EP-001'] }, 'Se consume EP-0012 sin cambios.'],
      ['names username for user', { tables_created: ['user'], endpoints_implemented: [] }, 'Validate username length.'],
      ['names the table after the section ends', { tables_created: ['orders'], endpoints_implemented: [] }, 'nada\n## Next\norders'],
    ])('still warns when the plan %s', (_label, growth, body) => {
      writeCycle({ status: 'completed', completed_at: '2026-09-09', ...growth });
      writePlan(`# plan\n\n## Decisiones técnicas\n${body}\n`);
      expect(lineAbout(validate(), 'flow: lite created')).toHaveLength(1);
    });
  });

  describe('sdd MCP registration', () => {
    const vscodeConfig = () => resolve(ws, '.vscode/mcp.json');

    it('warns, without failing, when a harness config cannot be parsed', () => {
      const original = fs.existsSync(vscodeConfig()) ? readFileSync(vscodeConfig(), 'utf-8') : null;
      fs.ensureDirSync(resolve(ws, '.vscode'));
      writeFileSync(vscodeConfig(), '{\n  // mine\n  "servers": {}\n}\n');
      try {
        const result = validate();
        expect(result.status).toBe(0);
        const lines = lineAbout(result, 'could not be parsed');
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('.vscode/mcp.json (Copilot)');
        expect(lines[0]).toContain('add the "sdd" server by hand');
      } finally {
        if (original === null) rmSync(vscodeConfig(), { force: true });
        else writeFileSync(vscodeConfig(), original);
      }
    });
  });

  describe('block cap', () => {
    const oversized = [task('TASK-001', 8), task('TASK-002', 8), task('TASK-003', 8)];
    const batches = [{ id: 'B-01', app: 'apps/demo-api', role: 'implementor-back', tasks: ['TASK-001', 'TASK-002', 'TASK-003'] }];

    it('warns for an open cycle and stays quiet for a completed one', () => {
      writeTasks(oversized, batches);
      rebuild();
      expect(lineAbout(validate(), 'exceeds the cap')).toHaveLength(1);
      writeCycle({ status: 'completed', completed_at: '2026-09-09' });
      expect(lineAbout(validate(), 'exceeds the cap')).toHaveLength(0);
    });
  });

  describe('journal threshold', () => {
    beforeEach(() => {
      const journal = resolve(ws, 'sdd/memory/journal');
      mkdirSync(journal, { recursive: true });
      for (let i = 1; i <= 6; i++) writeFileSync(join(journal, `2026-09-0${i}-fix-eburgos-00${i}.md`), 'entry\n');
      run('rebuild-catalog.mjs');
    });

    afterAll(() => {
      rmSync(resolve(ws, 'sdd/memory/journal'), { recursive: true, force: true });
      run('rebuild-catalog.mjs');
    });

    it('is an informational line after the report, never a warning, without --closing', () => {
      const result = validate();
      expect(result.status).toBe(0);
      expect(lineAbout(result, 'journal')).toHaveLength(0);
      expect(result.output).toMatch(/ℹ memory\/journal: 6 entries — distill at the next cycle close/);
      expect(result.output.indexOf('ℹ memory/journal')).toBeGreaterThan(result.output.indexOf('[validate-sdd] OK'));
    });

    it('is a warning again with --closing', () => {
      const result = validate('--closing');
      expect(result.status).toBe(0);
      expect(lineAbout(result, 'journal entries accumulated')).toHaveLength(1);
      expect(result.output).not.toContain('ℹ memory/journal');
    });
  });

  describe('canonical format', () => {
    const globalPath = () => resolve(ws, 'sdd/global.json');

    it('is quiet when every registry is canonical', () => {
      expect(lineAbout(validate(), 'canonical format')).toHaveLength(0);
      expect(run('sdd-format.mjs', ['--check']).status).toBe(0);
    });

    it('warns once with a sample and sdd:format fixes it without changing content', () => {
      const before = JSON.parse(readFileSync(globalPath(), 'utf-8'));
      writeFileSync(globalPath(), JSON.stringify(before));
      writeFileSync(tasksFile, JSON.stringify(JSON.parse(readFileSync(tasksFile, 'utf-8'))));
      const warned = validate();
      expect(warned.status).toBe(0);
      const lines = lineAbout(warned, 'canonical format');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/2 registry file\(s\) not in canonical format \(.*global\.json.*\) — run pnpm sdd:format/);

      const check = run('sdd-format.mjs', ['--check', '--json']);
      expect(check.status).toBe(1);
      expect(JSON.parse(check.output).out_of_format).toHaveLength(2);
      expect(readFileSync(globalPath(), 'utf-8')).toBe(JSON.stringify(before));

      expect(run('sdd-format.mjs').status).toBe(0);
      expect(readFileSync(globalPath(), 'utf-8')).toBe(`${JSON.stringify(before, null, 2)}\n`);
      expect(lineAbout(validate(), 'canonical format')).toHaveLength(0);
    });

    it('does not touch registries that are kit configuration', () => {
      const tools = resolve(ws, 'sdd/tools.json');
      writeFileSync(tools, readFileSync(tools, 'utf-8').trimEnd());
      const packs = resolve(ws, 'sdd/verify.json');
      writeFileSync(packs, JSON.stringify(JSON.parse(readFileSync(packs, 'utf-8'))));
      expect(lineAbout(validate(), 'canonical format')).toHaveLength(0);
      expect(run('sdd-format.mjs', ['--check']).status).toBe(0);
    });

    it('reports a registry that does not parse and exits 1', () => {
      writeFileSync(resolve(ws, 'sdd/api.json'), '{nope');
      const result = run('sdd-format.mjs');
      expect(result.status).toBe(1);
      expect(result.output).toContain('invalid JSON: sdd/api.json');
      run('sdd-format.mjs');
    });

    it.each([
      ['a duplicate key', '{"a": 1, "a": 2}', 'duplicate key "a"'],
      ['an integer beyond the safe range', '{"n": 12345678901234567890}', 'beyond the safe range'],
      ['a number that overflows', '{"n": 1e400}', 'out of range'],
    ])('skips a registry with %s instead of changing its data and exits 1', (_label, text, reason) => {
      const target = resolve(ws, 'sdd/api.json');
      const original = readFileSync(target, 'utf-8');
      writeFileSync(target, text);
      try {
        const result = run('sdd-format.mjs');
        expect(result.status).toBe(1);
        expect(result.output).toContain('skipped sdd/api.json');
        expect(result.output).toContain(reason);
        expect(readFileSync(target, 'utf-8')).toBe(text);
        expect(JSON.parse(run('sdd-format.mjs', ['--json']).output).lossy[0].file).toBe('api.json');
      } finally {
        writeFileSync(target, original);
      }
    });

    it('still rewrites a repeated key name that lives in different objects', () => {
      const target = resolve(ws, 'sdd/api.json');
      const original = readFileSync(target, 'utf-8');
      writeFileSync(target, '{"a": {"id": 1}, "b": [{"id": 2}, {"id": 3}], "id": "x"}');
      try {
        expect(run('sdd-format.mjs').status).toBe(0);
      } finally {
        writeFileSync(target, original);
      }
    });

    it('prints its usage with --help', () => {
      const result = run('sdd-format.mjs', ['--help']);
      expect(result.status).toBe(0);
      expect(result.output).toContain('Usage: pnpm sdd:format');
    });
  });
});
