import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resolve } from 'node:path';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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

  const gitWithEnv = (env: NodeJS.ProcessEnv, repo: string, ...args: string[]): Run => {
    const run = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      encoding: 'utf-8',
      env,
    });
    return { status: run.status, output: `${run.stdout ?? ''}${run.stderr ?? ''}` };
  };

  const git = (repo: string, ...args: string[]): Run => gitWithEnv(process.env, repo, ...args);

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

  const mergeBranches = (repo: string, left: string, right: string, env: NodeJS.ProcessEnv = process.env) => {
    expect(git(repo, 'checkout', left).status).toBe(0);
    return gitWithEnv(env, repo, 'merge', '--no-edit', right);
  };

  const driverOf = (kind: string) =>
    `node 'sdd/scripts/sdd-merge.mjs' driver ${kind} %O %A %B %P || { code=$?; [ $code -eq 127 ] || exit $code; git merge-file -L ours -L base -L theirs %A %O %B; }`;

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
    expect(first).toContain(`merge.sdd-json.driver ${driverOf('json')}`);
    expect(first).toContain(`merge.sdd-constitution.driver ${driverOf('constitution')}`);
    expect(first).toContain(`merge.sdd-generated.driver ${driverOf('generated')}`);
    expect(mergeScript(repo, 'install').status).toBe(0);
    expect(git(repo, 'config', '--local', '--get-regexp', '^merge\\.sdd-').output).toBe(first);
    const status = JSON.parse(mergeScript(repo, 'status', '--json').output);
    expect(status).toEqual({
      repository: true,
      drivers: { 'sdd-json': true, 'sdd-constitution': true, 'sdd-generated': true },
      states: { 'sdd-json': 'ok', 'sdd-constitution': 'ok', 'sdd-generated': 'ok' },
      attributes: true,
      node: true,
      ok: true,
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

  describe('FIX-e-burgos-023', () => {
    const changelogEntry = (change: string) => ({ date: '2026-01-01', change });
    const withChangelog = (...changes: string[]) =>
      jsonText(apiDoc(endpoint('EP-001', { changelog: changes.map(changelogEntry) })));

    it('install reescribe un driver viejo sin comillas y status lo marca desactualizado antes', async () => {
      const repo = await makeRepo();
      git(repo, 'config', '--local', 'merge.sdd-json.driver', 'node sdd/scripts/sdd-merge.mjs driver json %O %A %B %P');
      const before = JSON.parse(mergeScript(repo, 'status', '--json').output);
      expect(before.states['sdd-json']).toBe('outdated');
      expect(before.drivers['sdd-json']).toBe(false);
      expect(before.ok).toBe(false);
      expect(mergeScript(repo, 'install', '--quiet').status).toBe(0);
      expect(git(repo, 'config', '--local', '--get', 'merge.sdd-json.driver').output.trim()).toBe(driverOf('json'));
      expect(JSON.parse(mergeScript(repo, 'status', '--json').output).ok).toBe(true);
    });

    it('status avisa cuando el script del driver no existe', async () => {
      const repo = await makeRepo();
      git(repo, 'config', '--local', 'merge.sdd-json.driver', "node 'gone/sdd-merge.mjs' driver json %O %A %B %P");
      const status = JSON.parse(mergeScript(repo, 'status', '--json').output);
      expect(status.states['sdd-json']).toBe('script missing');
      expect(status.ok).toBe(false);
      expect(mergeScript(repo, 'status').output).toContain('merge.sdd-json        : script missing');
    });

    it('el driver arranca con sdd/ en una ruta con espacios', async () => {
      const repo = mkdtempSync(resolve(tmpdir(), 'harness-merge-repo-'));
      repos.push(repo);
      const project = 'my project';
      const registry = `${project}/sdd/api.json`;
      await fs.copy(resolve(kitSource, 'sdd'), resolve(repo, project, 'sdd'));
      git(repo, 'init', '-b', 'main');
      git(repo, 'config', 'user.name', 'Merge Test');
      git(repo, 'config', 'user.email', 'merge@example.test');
      expect(mergeScript(resolve(repo, project), 'install', '--quiet').status).toBe(0);
      await write(repo, registry, jsonText(apiDoc(endpoint('EP-001'))));
      commitAll(repo, 'base');
      await branchWith(repo, 'a', { [registry]: jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-002'))) });
      await branchWith(repo, 'b', { [registry]: jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-003'))) });
      expect(mergeBranches(repo, 'a', 'b').status).toBe(0);
      const doc = JSON.parse(await read(repo, registry));
      expect(doc['apps/api'].endpoints.map((e: { id: string }) => e.id)).toEqual(['EP-001', 'EP-002', 'EP-003']);
    });

    it('sin node en el PATH el driver cae a git merge-file y deja marcadores reales', async (context) => {
      const pathWithoutNode = '/usr/bin:/bin';
      if (['/usr/bin/node', '/bin/node'].some(existsSync) || !existsSync('/usr/bin/git')) context.skip();
      const repo = await makeRepo();
      await branchWith(repo, 'a', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-002'))) });
      await branchWith(repo, 'b', { 'sdd/api.json': jsonText(apiDoc(endpoint('EP-001'), endpoint('EP-003'))) });
      const merged = mergeBranches(repo, 'a', 'b', { ...process.env, PATH: pathWithoutNode });
      expect(merged.status).not.toBe(0);
      const text = await read(repo, 'sdd/api.json');
      expect(text).toContain('<<<<<<< ours');
      expect(text).toContain('"id": "EP-002"');
      expect(text).toContain('"id": "EP-003"');
      expect(text).toContain('>>>>>>> theirs');
    });

    it('un error real de git merge-file sale distinto de 0, avisa y deja el archivo como ours', async () => {
      const repo = await makeRepo();
      const ours = '{ "a": 10,\n "b": 2 }\n';
      await branchWith(repo, 'a', { 'sdd/api.json': ours });
      await branchWith(repo, 'b', { 'sdd/api.json': '{ "a": 1,\n "b": 2 }\u0000\n' });
      const merged = mergeBranches(repo, 'a', 'b');
      expect(merged.status).not.toBe(0);
      expect(merged.output).toContain('[sdd-merge] ✗ git merge-file failed');
      expect(await read(repo, 'sdd/api.json')).toBe(ours);
    });

    it('la misma entrada de changelog editada distinto en dos ramas queda en conflicto', async () => {
      const repo = await makeRepo();
      await write(repo, 'sdd/api.json', withChangelog('created'));
      commitAll(repo, 'changelog');
      await branchWith(repo, 'a', { 'sdd/api.json': withChangelog('created by a') });
      await branchWith(repo, 'b', { 'sdd/api.json': withChangelog('created by b') });
      const merged = mergeBranches(repo, 'a', 'b');
      expect(merged.status).not.toBe(0);
      expect(merged.output).toContain('apps/api.endpoints[EP-001].changelog');
      expect(await read(repo, 'sdd/api.json')).toContain('<<<<<<< ours');
    });

    it('una reserva liberada en una rama y tocada en la otra queda en conflicto', async () => {
      const repo = await makeRepo();
      const reservation = (app: string, extra: Record<string, unknown> = {}) => ({
        spec: 'spec-x-001-a',
        app,
        created_at: '2026-01-01',
        ...extra,
      });
      await write(repo, 'sdd/reservations.json', jsonText({ policy: 'warn', reservations: [reservation('api', { migration: '5' }), reservation('web')] }));
      commitAll(repo, 'reservations');
      await branchWith(repo, 'a', { 'sdd/reservations.json': jsonText({ policy: 'warn', reservations: [] }) });
      await branchWith(repo, 'b', {
        'sdd/reservations.json': jsonText({ policy: 'warn', reservations: [reservation('api', { migration: '6' }), reservation('web')] }),
      });
      const merged = mergeBranches(repo, 'a', 'b');
      expect(merged.status).not.toBe(0);
      expect(merged.output).toContain('reservations[spec-x-001-a:api]');
    });

    it('constitution.md: columna nueva en una rama y fila nueva en la otra no pierde la fila', async () => {
      const repo = await makeRepo();
      const wide = [
        '# Constitution',
        '',
        '| Subproyecto | Tipo | Rol en el sistema | Owner |',
        '| ----------- | ---- | ----------------- | ----- |',
        '| apps/a | api | Gateway | ana |',
        '',
        'closing',
        '',
      ].join('\n');
      await branchWith(repo, 'a', { 'sdd/context/constitution.md': wide });
      await branchWith(repo, 'b', {
        'sdd/context/constitution.md': constitutionText('| apps/a | api | Gateway |', '| apps/b | web | Portal |'),
      });
      const merged = mergeBranches(repo, 'a', 'b');
      expect(merged.status).not.toBe(0);
      const text = await read(repo, 'sdd/context/constitution.md');
      expect(text).toContain('<<<<<<< ours');
      expect(text).toContain('| apps/b | web | Portal |');
    });
  });
});
