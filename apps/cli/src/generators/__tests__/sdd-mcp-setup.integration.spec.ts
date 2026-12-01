import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resolve, join } from 'node:path';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';

const REPO_ROOT = resolve(__dirname, '../../..');
const FILES = ['.mcp.json', '.vscode/mcp.json', '.gemini/settings.json', '.agents/mcp_config.json'] as const;

describe.skipIf(process.platform === 'win32')('sdd-mcp-setup.mjs (integration)', () => {
  let ws: string;

  const read = (rel: string) => JSON.parse(readFileSync(join(ws, ...rel.split('/')), 'utf8')) as Record<string, any>;
  const raw = (rel: string) => readFileSync(join(ws, ...rel.split('/')), 'utf8');
  const setup = (...args: string[]) => {
    const run = spawnSync('node', [join(ws, 'sdd/scripts/sdd-mcp-setup.mjs'), ...args], { encoding: 'utf8', cwd: ws });
    return { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' };
  };
  const servers = (rel: string) => read(rel)[rel === '.vscode/mcp.json' ? 'servers' : 'mcpServers'] as Record<string, any>;
  const reset = async () => {
    await fs.writeJSON(join(ws, 'sdd/tools.json'), { rtk: { enabled: true } });
    for (const rel of FILES) await fs.remove(join(ws, ...rel.split('/')));
  };

  beforeAll(async () => {
    ws = mkdtempSync(resolve(tmpdir(), 'harness-mcp-setup-'));
    await generateSDD(ws, {
      projectName: 'mcp-setup', description: 'Workspace used to exercise sdd-mcp-setup.', packageScope: '@mcp-setup',
      apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
    }, { mergePackageJson: true });
    await fs.ensureDir(resolve(ws, 'node_modules'));
    for (const dep of ['ajv', 'ajv-formats', 'fast-deep-equal', 'fast-uri', 'json-schema-traverse', 'require-from-string']) {
      const src = resolve(REPO_ROOT, 'node_modules', dep);
      if (fs.existsSync(src)) await fs.ensureSymlink(src, resolve(ws, 'node_modules', dep));
    }
  }, 120_000);

  afterAll(() => rmSync(ws, { recursive: true, force: true }));

  it('la instalación registra sdd en los cuatro archivos MCP y deja el script sdd:mcp', async () => {
    expect(servers('.mcp.json')['sdd']).toEqual({ command: 'node', args: ['sdd/scripts/sdd-mcp.mjs'] });
    expect(servers('.agents/mcp_config.json')['sdd']).toEqual({ command: 'node', args: ['sdd/scripts/sdd-mcp.mjs'] });
    expect(servers('.vscode/mcp.json')['sdd']).toEqual({ type: 'stdio', command: 'node', args: ['sdd/scripts/sdd-mcp.mjs'] });
    expect(servers('.gemini/settings.json')['sdd']).toEqual({ command: 'node', args: ['sdd/scripts/sdd-mcp.mjs'] });
    expect((await fs.readJSON(join(ws, 'package.json'))).scripts['sdd:mcp']).toBe('node sdd/scripts/sdd-mcp-setup.mjs');
    expect(read('sdd/tools.json')['sdd_mcp']).toEqual({ enabled: true });
  });

  it('es idempotente: la segunda corrida no cambia nada ni imprime con --quiet', () => {
    const before = FILES.map(raw);
    const run = setup('--project', '--quiet');
    expect(run).toEqual({ status: 0, stdout: '', stderr: '' });
    expect(FILES.map(raw)).toEqual(before);
    expect(setup('--project').stdout).toContain('.mcp.json: unchanged');
  });

  it('no pisa otras entradas ni el resto del archivo, y avisa de una entrada propia', async () => {
    await reset();
    await fs.writeJSON(join(ws, '.mcp.json'), { mcpServers: { other: { command: 'x' } }, extra: 1 });
    await fs.ensureDir(join(ws, '.vscode'));
    await fs.writeJSON(join(ws, '.vscode/mcp.json'), { servers: { sdd: { command: 'python', args: ['mine.py'] } } });
    const run = setup('--project');
    expect(run.status).toBe(0);
    expect(read('.mcp.json')).toEqual({ mcpServers: { other: { command: 'x' }, sdd: { command: 'node', args: ['sdd/scripts/sdd-mcp.mjs'] } }, extra: 1 });
    expect(servers('.vscode/mcp.json')['sdd']).toEqual({ command: 'python', args: ['mine.py'] });
    expect(run.stderr).toContain('.vscode/mcp.json has your own "sdd" entry');
    expect(servers('.gemini/settings.json')['sdd']).toBeDefined();
  });

  it('un archivo roto se avisa y se deja como está sin frenar a los demás', async () => {
    await reset();
    await fs.ensureDir(join(ws, '.gemini'));
    writeFileSync(join(ws, '.gemini/settings.json'), '{ "mcpServers": // roto\n');
    const run = setup('--project');
    expect(run.status).toBe(0);
    expect(run.stderr).toContain('.gemini/settings.json is not valid JSON');
    expect(raw('.gemini/settings.json')).toBe('{ "mcpServers": // roto\n');
    expect(servers('.mcp.json')['sdd']).toBeDefined();
    const container = setup('--status', '--json');
    expect(JSON.parse(container.stdout).registered['.gemini/settings.json']).toBe('broken');
  });

  it('--disable quita solo la entrada del kit, apaga el interruptor y --enable la devuelve', async () => {
    await reset();
    setup('--project');
    await fs.writeJSON(join(ws, '.vscode/mcp.json'), { servers: { sdd: { command: 'python' }, keep: { command: 'k' } } });
    const off = setup('--disable');
    expect(off.status).toBe(0);
    expect(read('sdd/tools.json')['sdd_mcp']).toEqual({ enabled: false });
    expect(servers('.mcp.json')).toEqual({});
    expect(servers('.gemini/settings.json')).toEqual({});
    expect(servers('.agents/mcp_config.json')).toEqual({});
    expect(servers('.vscode/mcp.json')).toEqual({ sdd: { command: 'python' }, keep: { command: 'k' } });
    expect(setup('--project', '--quiet').stdout).toBe('');
    expect(servers('.mcp.json')).toEqual({});
    const on = setup('--enable');
    expect(on.status).toBe(0);
    expect(servers('.mcp.json')['sdd']).toBeDefined();
    expect(read('sdd/tools.json')['sdd_mcp']).toEqual({ enabled: true });
  });

  it('Antigravity: .agents/mcp_config.json conserva lo ajeno, no se pisa si tiene comentarios y no se crea con el interruptor apagado', async () => {
    await reset();
    await fs.ensureDir(join(ws, '.agents'));
    await fs.writeJSON(join(ws, '.agents/mcp_config.json'), { mcpServers: { other: { command: 'x' } }, extra: 1 });
    expect(setup('--project').stdout).toContain('mcp .agents/mcp_config.json: created');
    expect(read('.agents/mcp_config.json')).toEqual({ mcpServers: { other: { command: 'x' }, sdd: { command: 'node', args: ['sdd/scripts/sdd-mcp.mjs'] } }, extra: 1 });
    expect(setup('--project').stdout).toContain('mcp .agents/mcp_config.json: unchanged');

    writeFileSync(join(ws, '.agents/mcp_config.json'), '{ // mine\n  "mcpServers": {}\n}\n');
    const commented = setup('--project');
    expect(commented.stderr).toContain('.agents/mcp_config.json is not valid JSON');
    expect(commented.stderr).toContain('add the "sdd" entry by hand');
    expect(raw('.agents/mcp_config.json')).toBe('{ // mine\n  "mcpServers": {}\n}\n');

    await reset();
    await fs.writeJSON(join(ws, 'sdd/tools.json'), { rtk: { enabled: true }, sdd_mcp: { enabled: false } });
    expect(setup('--project').status).toBe(0);
    expect(existsSync(join(ws, '.agents/mcp_config.json'))).toBe(false);
  });

  it('con la clave sdd_mcp ausente el servidor se registra (apagarlo es explícito)', async () => {
    await reset();
    expect(setup('--project', '--quiet').status).toBe(0);
    expect(servers('.mcp.json')['sdd']).toBeDefined();
    expect(existsSync(join(ws, '.vscode/mcp.json'))).toBe(true);
  });

  it('--status hace un initialize real contra el servidor y lista el registro por archivo', async () => {
    await reset();
    setup('--project');
    const status = JSON.parse(setup('--status', '--json').stdout);
    expect(status.enabled).toBe(true);
    expect(status.registered).toEqual({
      '.mcp.json': 'registered',
      '.vscode/mcp.json': 'registered',
      '.gemini/settings.json': 'registered',
      '.agents/mcp_config.json': 'registered',
    });
    expect(status.server).toMatchObject({ ok: true, name: 'sdd', protocolVersion: '2025-06-18' });
    expect(status.server.tools).toBeGreaterThanOrEqual(23);
    const human = setup('--status');
    expect(human.status).toBe(0);
    expect(human.stdout).toContain('server: sdd');
  });

  it('--status falla (exit 1) con el interruptor prendido y el servidor roto', async () => {
    const server = join(ws, 'sdd/scripts/sdd-mcp.mjs');
    const original = readFileSync(server, 'utf8');
    writeFileSync(server, 'process.exit(3);\n');
    try {
      const run = setup('--status', '--json');
      expect(run.status).toBe(1);
      expect(JSON.parse(run.stdout).server.ok).toBe(false);
    } finally {
      writeFileSync(server, original);
    }
  });

  it('opciones desconocidas son un error de uso y el validador acepta el interruptor', () => {
    const bad = setup('--nope');
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('Usage: pnpm sdd:mcp');
    setup('--enable');
    const validate = spawnSync('node', [join(ws, 'sdd/scripts/validate-sdd.mjs')], { encoding: 'utf8', cwd: ws });
    expect(validate.status, validate.stdout + validate.stderr).toBe(0);
  });
});
