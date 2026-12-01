import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resolve } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';

type Run = { status: number | null; output: string };

const endpoint = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  method: 'GET',
  path: `/${id.toLowerCase()}`,
  status: 'defined',
  description: `endpoint ${id}`,
  changelog: [],
  ...extra,
});

const apiDoc = (...endpoints: unknown[]) => ({ 'apps/api': { endpoints } });
const jsonText = (doc: unknown) => `${JSON.stringify(doc, null, 2)}\n`;

const constitutionText = (...rows: string[]) =>
  [
    '# Constitution',
    '',
    '| Subproyecto | Tipo | Rol en el sistema |',
    '| ----------- | ---- | ----------------- |',
    ...rows,
    '',
    'closing',
    '',
  ].join('\n');

describe.skipIf(process.platform === 'win32')('sdd-merge.mjs (integration)', () => {
  let kitSource: string;
  const repos: string[] = [];

  beforeAll(async () => {
    kitSource = mkdtempSync(resolve(tmpdir(), 'harness-merge-kit-'));
    await generateSDD(
      kitSource,
      {
        projectName: 'merge-proj',
        description: 'Workspace used to exercise the merge drivers.',
        packageScope: '@merge',
        apps: [{ name: 'demo-api', type: 'nestjs' }],
        libs: [],
        services: [],
        sddProfile: 'solo',
      },
      { mergePackageJson: true },
    );
  });

  afterAll(() => {
    rmSync(kitSource, { recursive: true, force: true });
    for (const repo of repos) rmSync(repo, { recursive: true, force: true });
  });

  const git = (repo: string, ...args: string[]): Run => {
    const run = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      encoding: 'utf-8',
    });
    return { status: run.status, output: `${run.stdout ?? ''}${run.stderr ?? ''}` };
  };

  const mergeScript = (repo: string, ...args: string[]): Run => {
    const run = spawnSync('node', [resolve(repo, 'sdd/scripts/sdd-merge.mjs'), ...args], { cwd: repo, encoding: 'utf-8' });
    return { status: run.status, output: `${run.stdout ?? ''}${run.stderr ?? ''}` };
  };

  const write = (repo: string, file: string, text: string) => fs.outputFile(resolve(repo, file), text);
  const read = (repo: string, file: string) => fs.readFile(resolve(repo, file), 'utf-8');

  const commitAll = (repo: string, message: string) => {
    git(repo, 'add', '-A');
    expect(git(repo, 'commit', '-m', message).status).toBe(0);
  };

  const makeRepo = async (options: { install: boolean } = { install: true }) => {
    const repo = mkdtempSync(resolve(tmpdir(), 'harness-merge-repo-'));
    repos.push(repo);
    await fs.copy(resolve(kitSource, 'sdd'), resolve(repo, 'sdd'));
    git(repo, 'init', '-b', 'main');
    git(repo, 'config', 'user.name', 'Merge Test');
    git(repo, 'config', 'user.email', 'merge@example.test');
    if (options.install) expect(mergeScript(repo, 'install', '--quiet').status).toBe(0);
    await write(repo, 'sdd/api.json', jsonText(apiDoc(endpoint('EP-001'))));
    await write(repo, 'sdd/context/constitution.md', constitutionText('| apps/a | api | Gateway |'));
    commitAll(repo, 'base');
    return repo;
  };

  const branchWith = async (repo: string, branch: string, writes: Record<string, string>) => {
    expect(git(repo, 'checkout', '-b', branch, 'main').status).toBe(0);
    for (const [file, text] of Object.entries(writes)) await write(repo, file, text);
    commitAll(repo, branch);
  };

  const mergeBranches = (repo: string, left: string, right: string) => {
    expect(git(repo, 'checkout', left).status).toBe(0);
    return git(repo, 'merge', '--no-edit', right);
  };

  it('el kit trae el script y las líneas de atributos', async () => {
    expect(await fs.pathExists(resolve(kitSource, 'sdd/scripts/sdd-merge.mjs'))).toBe(true);
    const attributes = await fs.readFile(resolve(kitSource, 'sdd/.gitattributes'), 'utf-8');
    expect(attributes).toContain('/api.json merge=sdd-json');
    expect(attributes).toContain('/context/constitution.md merge=sdd-constitution');
    expect(attributes).toContain('/tasks.json merge=sdd-generated');
  });

  it('los patrones anclados alcanzan solo los registros de la raíz de sdd/', async () => {
    const repo = await makeRepo();
    const probe = [
      'sdd/global.json',
      'sdd/api.json',
      'sdd/components.json',
      'sdd/schema.json',
      'sdd/fixes.json',
      'sdd/reservations.json',
      'sdd/specs/index.json',
      'sdd/tasks.json',
      'sdd/catalog.json',
      'sdd/context/constitution.md',
      'sdd/specs/spec-x/cycles/cycle-01/tasks.json',
      'sdd/specs/spec-x/api.json',
      'sdd/context/apps/demo-api/constitution.md',
    ];
    const attrs = new Map(
      git(repo, 'check-attr', 'merge', '--', ...probe)
        .output.trim()
        .split('\n')
        .map((line) => {
          const [file, , value] = line.split(': ');
          return [file, value] as const;
        }),
    );
    expect(Object.fromEntries(attrs)).toEqual({
      'sdd/global.json': 'sdd-json',
      'sdd/api.json': 'sdd-json',
      'sdd/components.json': 'sdd-json',
      'sdd/schema.json': 'sdd-json',
      'sdd/fixes.json': 'sdd-json',
      'sdd/reservations.json': 'sdd-json',
      'sdd/specs/index.json': 'sdd-json',
      'sdd/tasks.json': 'sdd-generated',
      'sdd/catalog.json': 'sdd-generated',
      'sdd/context/constitution.md': 'sdd-constitution',
      'sdd/specs/spec-x/cycles/cycle-01/tasks.json': 'unspecified',
      'sdd/specs/spec-x/api.json': 'unspecified',
      'sdd/context/apps/demo-api/constitution.md': 'unspecified',
    });
  });

  it('install registra los tres drivers y es idempotente', async () => {
    const repo = await makeRepo({ install: false });
    expect(mergeScript(repo, 'status', '--json').output).toContain('"sdd-json": false');
    expect(mergeScript(repo, 'install').status).toBe(0);
    const first = git(repo, 'config', '--local', '--get-regexp', '^merge\\.sdd-').output;
    expect(first).toContain('merge.sdd-json.driver node sdd/scripts/sdd-merge.mjs driver json %O %A %B %P');
    expect(first).toContain('merge.sdd-constitution.driver node sdd/scripts/sdd-merge.mjs driver constitution %O %A %B %P');
    expect(first).toContain('merge.sdd-generated.driver node sdd/scripts/sdd-merge.mjs driver generated %O %A %B %P');
    expect(mergeScript(repo, 'install').status).toBe(0);
    expect(git(repo, 'config', '--local', '--get-regexp', '^merge\\.sdd-').output).toBe(first);
    const status = JSON.parse(mergeScript(repo, 'status', '--json').output);
    expect(status).toEqual({
      repository: true,
      drivers: { 'sdd-json': true, 'sdd-constitution': true, 'sdd-generated': true },
      attributes: true,
    });
  });

  it('install fuera de un repo git no hace nada y sale 0', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'harness-merge-nogit-'));
    repos.push(dir);
    await fs.copy(resolve(kitSource, 'sdd'), resolve(dir, 'sdd'));
    const quiet = mergeScript(dir, 'install', '--quiet');
    expect(quiet).toEqual({ status: 0, output: '' });
    expect(mergeScript(dir, 'install').status).toBe(0);
  });

  it('el uso: --help sale 0, sin comando instala, comando desconocido sale 2', async () => {
    const repo = await makeRepo();
    const help = mergeScript(repo, '--help');
    expect(help.status).toBe(0);
    expect(help.output).toContain('Usage:');
    expect(mergeScript(repo).status).toBe(0);
    expect(mergeScript(repo, 'nope').status).toBe(2);
    expect(mergeScript(repo, 'driver', 'json').status).toBe(2);
  });

  it('altas de endpoints en dos ramas se mergean limpias con los dos', async () => {
    const repo = await makeRepo();
    await branchWith(repo, 'a', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-002'))) });
    await branchWith(repo, 'b', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-003'))) });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).toBe(0);
    const doc = JSON.parse(await read(repo, 'sdd/api.json'));
    expect(doc['apps/api'].endpoints.map((e: { id: string }) => e.id)).toEqual(['EP-001', 'EP-002', 'EP-003']);
    expect(await read(repo, 'sdd/api.json')).toBe(jsonText(doc));
  });

  it('el mismo campo cambiado distinto deja el merge en conflicto con marcadores', async () => {
    const repo = await makeRepo();
    await branchWith(repo, 'a', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001', { description: 'ours' }))) });
    await branchWith(repo, 'b', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001', { description: 'theirs' }))) });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).not.toBe(0);
    expect(merged.output).toContain('apps/api.endpoints[EP-001].description');
    const text = await read(repo, 'sdd/api.json');
    expect(text).toContain('<<<<<<< ours');
    expect(text).toContain('"description": "ours"');
    expect(text).toContain('"description": "theirs"');
    expect(text).toContain('>>>>>>> theirs');
  });

  it('filas nuevas de constitution.md en las dos ramas se mergean limpias', async () => {
    const repo = await makeRepo();
    await branchWith(repo, 'a', {
      'sdd/context/constitution.md': constitutionText('| apps/a | api | Gateway |', '| apps/b | web | Portal |'),
    });
    await branchWith(repo, 'b', {
      'sdd/context/constitution.md': constitutionText('| apps/a | api | Gateway |', '| apps/c | lib | Utils |'),
    });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).toBe(0);
    expect(await read(repo, 'sdd/context/constitution.md')).toBe(
      constitutionText('| apps/a | api | Gateway |', '| apps/b | web | Portal |', '| apps/c | lib | Utils |'),
    );
  });

  it('constitution.md con texto cambiado en los dos lados cae al merge de texto', async () => {
    const repo = await makeRepo();
    await branchWith(repo, 'a', {
      'sdd/context/constitution.md': constitutionText('| apps/a | api | Gateway |').replace('closing', 'ours'),
    });
    await branchWith(repo, 'b', {
      'sdd/context/constitution.md': constitutionText('| apps/a | api | Gateway |').replace('closing', 'theirs'),
    });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).not.toBe(0);
    expect(await read(repo, 'sdd/context/constitution.md')).toContain('<<<<<<< ours');
  });

  it('un registro generado se queda con el nuestro, mergea limpio y avisa cómo regenerar', async () => {
    const repo = await makeRepo();
    await write(repo, 'sdd/tasks.json', jsonText({ tasks: [] }));
    commitAll(repo, 'tasks');
    await branchWith(repo, 'a', { 'sdd/tasks.json': jsonText({ tasks: ['a'] }) });
    await branchWith(repo, 'b', { 'sdd/tasks.json': jsonText({ tasks: ['b'] }) });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).toBe(0);
    expect(merged.output).toContain('pnpm sdd:rebuild-tasks-index && pnpm sdd:rebuild-catalog');
    expect(JSON.parse(await read(repo, 'sdd/tasks.json'))).toEqual({ tasks: ['a'] });
  });

  it('un JSON que no parsea cae al merge de texto', async () => {
    const repo = await makeRepo();
    await branchWith(repo, 'a', { 'sdd/api.json': '{ not json ours\n' });
    await branchWith(repo, 'b', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-003'))) });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).not.toBe(0);
    expect(await read(repo, 'sdd/api.json')).toContain('<<<<<<< ours');
  });

  it('sin install el merge cae al de texto y no rompe', async () => {
    const repo = await makeRepo({ install: false });
    await branchWith(repo, 'a', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-002'))) });
    await branchWith(repo, 'b', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-003'))) });
    const merged = mergeBranches(repo, 'a', 'b');
    expect(merged.status).not.toBe(0);
    expect(merged.output).toContain('CONFLICT');
    expect(await read(repo, 'sdd/api.json')).toContain('<<<<<<< HEAD');
  });
});
