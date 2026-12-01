import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resolve, join } from 'node:path';
import { existsSync, mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { tmpdir } from 'node:os';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';
import { createSpec } from '../spec.generator.js';

const REPO_ROOT = resolve(__dirname, '../../..');
const KIT_SCRIPTS = resolve(REPO_ROOT, 'templates/sdd/scripts');
const identity = { model: 'claude/sonnet', effort: 'medium', agent: 'implementor-back' };

type Json = any;
type Response = { jsonrpc: string; id: number | null; result?: Json; error?: { code: number; message: string } };
type Client = {
  request(method: string, params?: Json): Promise<Response>;
  notify(method: string, params?: Json): void;
  raw(line: string): void;
  call(name: string, args?: Json): Promise<Json>;
  stdout: string[];
  stderr(): string;
  close(): Promise<number | null>;
  child: ChildProcessWithoutNullStreams;
  exited: Promise<number | null>;
};

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitFor = async (check: () => boolean, ms = 10_000) => {
  const limit = Date.now() + ms;
  while (!check() && Date.now() < limit) await sleep(50);
  return check();
};

const HOLD_SCRIPT = `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const tag = process.argv[2];
const stubborn = "process.on('SIGTERM', () => undefined); setInterval(() => undefined, 1000);";
const grandchild = spawn(process.execPath, ['-e', stubborn], { stdio: 'ignore' });
process.on('SIGTERM', () => undefined);
writeFileSync(tag + '.pid', String(grandchild.pid));
setInterval(() => undefined, 1000);
`;
const ECHO_SCRIPT = `console.log(JSON.stringify({ ok: true, argv: process.argv.slice(2), nested: { id: 'X-1', deep: { hidden: 1 } }, marker: 'SDD-BIND fix=FIX-x-001 worktree=%2Ftmp' }));`;
const BIG_SCRIPT = `process.stdout.write('x'.repeat(200000));`;
const PWNED_SCRIPT = `import { writeFileSync } from 'node:fs'; writeFileSync(new URL('../../PWNED', import.meta.url), 'ran');`;

const opsCommand = (name: string, script: string, extra: Json = {}) => ({
  name, pnpm: `sdd:${name.replace(/_/g, '-')}`, script, description: name, writes: false, binds: false, output: 'text', args: [], ...extra,
});
const tagArg = { name: 'tag', kind: 'positional', type: 'string', required: true, description: 'tag', pattern: '^[a-z0-9-]+$' };
const noteArg = { name: 'note', kind: 'flag', type: 'string', description: 'free text', maxLength: 500 };
const OPS_COMMANDS = [
  opsCommand('zz_hold', 'zz-hold.mjs', { timeout_seconds: 60, args: [tagArg] }),
  opsCommand('zz_hold_short', 'zz-hold.mjs', { timeout_seconds: 1, args: [tagArg] }),
  opsCommand('zz_echo', 'zz-echo.mjs', { output: 'json', binds: true, inline_flags: true, args: [noteArg] }),
  opsCommand('zz_echo_spaced', 'zz-echo.mjs', { output: 'json', args: [noteArg] }),
  opsCommand('zz_big', 'zz-big.mjs'),
];
const OPS_SCRIPTS = { 'zz-hold.mjs': HOLD_SCRIPT, 'zz-echo.mjs': ECHO_SCRIPT, 'zz-big.mjs': BIG_SCRIPT };

describe.skipIf(process.platform === 'win32')('sdd-mcp.mjs (integration)', () => {
  let parent: string;
  let ws: string;
  let ws2: string;
  let home: string;
  let specId: string;
  let folder: string;
  let ops: string;
  let machineServer: string;
  const clients: Client[] = [];

  const sdd = (root: string, ...parts: string[]) => join(root, 'sdd', ...parts);

  const miniProject = async (root: string, name: string, commands: Json[], scripts: Record<string, string>) => {
    await fs.ensureDir(sdd(root, 'scripts'));
    await fs.writeJSON(sdd(root, 'global.json'), { project: name });
    await fs.writeJSON(sdd(root, 'commands.json'), { version: 1, commands });
    for (const [file, body] of Object.entries(scripts)) await fs.writeFile(sdd(root, 'scripts', file), body);
  };

  const copyServer = async (dir: string) => {
    await fs.ensureDir(dir);
    await fs.copy(join(KIT_SCRIPTS, 'sdd-mcp.mjs'), join(dir, 'sdd-mcp.mjs'));
    await fs.copy(join(KIT_SCRIPTS, 'lib'), join(dir, 'lib'));
  };

  const linkAjv = async (root: string) => {
    await fs.ensureDir(resolve(root, 'node_modules'));
    for (const dep of ['ajv', 'ajv-formats', 'fast-deep-equal', 'fast-uri', 'json-schema-traverse', 'require-from-string']) {
      const src = resolve(REPO_ROOT, 'node_modules', dep);
      if (fs.existsSync(src)) await fs.ensureSymlink(src, resolve(root, 'node_modules', dep));
    }
  };

  const generate = async (root: string, name: string) => {
    await fs.ensureDir(root);
    await generateSDD(root, {
      projectName: name, description: `Workspace ${name} used to exercise the MCP server.`, packageScope: `@${name}`,
      apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
    }, { mergePackageJson: true });
    await linkAjv(root);
  };

  const start = (root: string, env: Record<string, string> = {}, { server = sdd(root, 'scripts/sdd-mcp.mjs'), cwd = root } = {}): Client => {
    const child: ChildProcessWithoutNullStreams = spawn('node', [server], {
      cwd,
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: '',
        GEMINI_PROJECT_DIR: '',
        HOME: home,
        SDD_USER_HOME: home,
        SDD_HARNESS_HOME: join(home, '.sdd-harness'),
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        ...env,
      },
    });
    const stdout: string[] = [];
    const waiting = new Map<number, (response: Response) => void>();
    let buffer = '';
    let errors = '';
    let nextId = 1;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => (errors += chunk));
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        stdout.push(line);
        const message = JSON.parse(line) as Response;
        waiting.get(message.id as number)?.(message);
        newline = buffer.indexOf('\n');
      }
    });
    const send = (message: Json) => child.stdin.write(`${JSON.stringify(message)}\n`);
    const exited = new Promise<number | null>((done) => child.on('close', (code) => done(code)));
    child.stdin.on('error', () => undefined);
    const client: Client = {
      child,
      exited,
      stdout,
      stderr: () => errors,
      request: (method, params) =>
        new Promise((done) => {
          const id = nextId++;
          waiting.set(id, done);
          send({ jsonrpc: '2.0', id, method, params });
        }),
      notify: (method, params) => send({ jsonrpc: '2.0', method, params }),
      raw: (line) => child.stdin.write(`${line}\n`),
      call: async (name, args = {}) => {
        const response = await client.request('tools/call', { name, arguments: args });
        return response.error ? { rpcError: response.error } : response.result;
      },
      close: () =>
        new Promise((done) => {
          if (child.exitCode !== null) return done(child.exitCode);
          child.on('close', (code) => done(code));
          child.stdin.end();
        }),
    };
    clients.push(client);
    return client;
  };

  const text = (result: Json): string => result.content[0].text;
  const initialize = async (client: Client) => {
    await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    client.notify('notifications/initialized');
  };

  beforeAll(async () => {
    parent = realpathSync(mkdtempSync(resolve(tmpdir(), 'harness mcp ')));
    home = join(parent, 'home');
    await fs.ensureDir(home);
    ws = join(parent, 'work-one');
    ws2 = join(parent, 'work-two');
    await generate(ws, 'mcp-one');
    await generate(ws2, 'mcp-two');
    const created = await createSpec(ws, { slug: 'orders', author: 'eburgos', app: 'apps/demo-api', title: 'Orders' });
    specId = created.specId;
    folder = created.folder;
    const cycleDir = resolve(ws, folder, 'cycles', 'cycle-01');
    const documentPath = (name: string) => `${folder}/cycles/cycle-01/${name}`;
    await fs.ensureDir(cycleDir);
    await fs.writeJSON(join(cycleDir, 'cycle.json'), {
      $schema: '../../../../schemas/cycle.schema.json', cycle: 1, module: 'orders', spec: specId, apps: ['apps/demo-api'], phase: 'build', flow: 'full',
      objectives: ['Ship orders'], status: 'in-progress', started_at: '2026-09-08', completed_at: null,
      documents: { functional: documentPath('functional.md'), planner: documentPath('planner.md'), architect: documentPath('architect.md'), tasks: documentPath('tasks.json') },
      artifacts: [], metrics: null, tables_created: [], endpoints_implemented: [], components_created: [], issues_found: [], reviewer_report: null,
    }, { spaces: 2 });
    await fs.writeJSON(join(cycleDir, 'tasks.json'), {
      $schema: '../../../../schemas/cycle-tasks.schema.json', spec: specId, cycle: 1, module: 'orders', apps: ['apps/demo-api'], flow: 'full',
      user_stories_generated: true, prerequisites: { tasks_generated: true },
      tasks: [{ id: 'TASK-001', title: 'First', user_stories: ['US-1-001'], estimation_hours: 1, story_points: 3, depends_on: [], status: 'pending', files: [] }],
      batches: [{ id: 'B-01', app: 'apps/demo-api', role: 'implementor-back', tasks: ['TASK-001'] }],
    }, { spaces: 2 });
    await fs.writeFile(join(cycleDir, 'planner.md'), '## Plan\n\n### TASK-001: First\nSee D-01.\n');
    await fs.writeFile(join(cycleDir, 'architect.md'), '# Arch\n\n### D-01. Decision\nuse it\n');
    await fs.writeFile(join(cycleDir, 'functional.md'), '# Func\n\n### US-1-001: Story\n\n- [ ] CA-001: works\n');

    execFileSync('node', [sdd(ws, 'scripts/rebuild-tasks-index.mjs')], { cwd: ws });

    const extra = { name: 'format_dry', pnpm: 'sdd:format', script: 'sdd-format.mjs', prefix: ['--check'], description: 'Dry format check', writes: false, binds: false, output: 'json', args: [] };
    const catalog = await fs.readJSON(sdd(ws2, 'commands.json'));
    catalog.commands = [...catalog.commands.filter((command: { name: string }) => command.name !== 'release'), extra];
    await fs.writeJSON(sdd(ws2, 'commands.json'), catalog, { spaces: 2 });
    await fs.ensureDir(join(home, '.sdd-harness'));
    await fs.writeJSON(join(home, '.sdd-harness', 'projects.json'), { projects: [{ path: ws2 }, { path: join(parent, 'gone') }] });

    ops = join(parent, 'ops');
    await miniProject(ops, 'mcp-ops', OPS_COMMANDS, OPS_SCRIPTS);
    await copyServer(sdd(ops, 'scripts'));
    machineServer = join(parent, 'machine', 'mcp', 'server');
    await copyServer(machineServer);
  }, 180_000);

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => null)));
    rmSync(parent, { recursive: true, force: true });
  });

  it('negocia el protocolo, anuncia sus capacidades y mantiene stdout limpio', async () => {
    const client = start(ws);
    const modern = await client.request('initialize', { protocolVersion: '2025-03-26' });
    expect(modern.result.protocolVersion).toBe('2025-03-26');
    expect(modern.result.serverInfo.name).toBe('sdd');
    expect(modern.result.capabilities).toEqual({ tools: { listChanged: false }, resources: {} });
    expect(modern.result.instructions.split('\n')).toHaveLength(2);
    const unknown = await client.request('initialize', { protocolVersion: '1999-01-01' });
    expect(unknown.result.protocolVersion).toBe('2025-11-25');
    client.notify('notifications/initialized');
    expect((await client.request('ping')).result).toEqual({});
    expect((await client.request('prompts/list')).error?.code).toBe(-32601);
    client.raw('{ esto no es json');
    client.raw('[1]');
    expect((await client.request('ping')).result).toEqual({});
    const codes = client.stdout.map((line) => JSON.parse(line).error?.code ?? 0).sort((a, b) => a - b);
    expect(codes).toEqual([-32700, -32601, -32600, 0, 0, 0, 0]);
    expect(await client.close()).toBe(0);
    expect(client.stderr()).toBe('');
  });

  it('tools/list: una tool por comando del catálogo con inputSchema, más las tres propias', async () => {
    const client = start(ws);
    await initialize(client);
    const tools = (await client.request('tools/list')).result.tools as Json[];
    const catalog = await fs.readJSON(sdd(ws, 'commands.json'));
    expect(tools.map((tool) => tool.name)).toEqual([...catalog.commands.map((command: { name: string }) => `sdd_${command.name}`), 'sdd_projects', 'sdd_status', 'sdd_context']);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(typeof tool.description).toBe('string');
    }
    const fixOpen = tools.find((tool) => tool.name === 'sdd_fix_open');
    expect(fixOpen.description).toMatch(/Writes sdd\//);
    expect(fixOpen.annotations.readOnlyHint).toBe(false);
    expect(fixOpen.inputSchema.required).toEqual(['spec', 'title', 'type', 'severity']);
    expect(tools.find((tool) => tool.name === 'sdd_gate').annotations.readOnlyHint).toBe(true);
  });

  it('sesión real: sdd_use, sdd_fix_open, sdd_fix_close y sdd_validate sobre el repo', async () => {
    const client = start(ws);
    await initialize(client);

    const bound = await client.call('sdd_use', { unit: specId, cycle: 'cycle-01' });
    expect(bound.isError).toBe(false);
    expect(bound.structuredContent.ok).toBe(true);
    expect(text(bound)).toMatch(new RegExp(`^SDD-BIND spec=${specId} cycle=cycle-01 worktree=${encodeURIComponent(ws).replace(/[.]/g, '\\.')}$`, 'm'));

    const opened = await client.call('sdd_fix_open', { spec: 'orders', title: 'Crash al abrir órdenes', type: 'BUGFIX', severity: 'high', author: 'eburgos' });
    expect(opened.isError).toBe(false);
    const id = opened.structuredContent.fix.id as string;
    expect(id).toMatch(/^FIX-/);
    expect(text(opened)).toMatch(new RegExp(`^SDD-BIND fix=${id} `, 'm'));
    const registered = JSON.parse(readFileSync(sdd(ws, 'fixes.json'), 'utf8')).fixes.find((fix: { id: string }) => fix.id === id);
    expect(registered.status).toBe('in-progress');

    const closed = await client.call('sdd_fix_close', { fix: id, files: ['src/a.ts', 'src/b.ts'], tokens: 1000, ...identity });
    expect(closed.isError, text(closed)).toBe(false);
    expect(JSON.parse(readFileSync(sdd(ws, 'fixes.json'), 'utf8')).fixes.find((fix: { id: string }) => fix.id === id).status).toBe('implemented');

    const validated = await client.call('sdd_validate');
    expect(validated.isError, text(validated)).toBe(false);
    expect(validated.structuredContent).toEqual({ exitCode: 0 });
    expect(text(validated)).toContain('OK');
  });

  it('argumentos inválidos se rechazan antes de ejecutar y no tocan los registros', async () => {
    const client = start(ws);
    await initialize(client);
    const before = readFileSync(sdd(ws, 'fixes.json'), 'utf8');
    const bad = await client.call('sdd_fix_open', { spec: 'orders', title: '--type', type: 'NOPE', extra: true });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('Invalid arguments');
    expect(bad.structuredContent.problems.length).toBeGreaterThanOrEqual(4);
    expect(readFileSync(sdd(ws, 'fixes.json'), 'utf8')).toBe(before);
    const traversal = await client.call('sdd_fix_close', { fix: 'FIX-x-001', files: ['../../etc/passwd'], tokens: 1, ...identity });
    expect(traversal.isError).toBe(true);
    expect(text(traversal)).toContain('without ".."');
    expect((await client.call('sdd_nope')).rpcError.code).toBe(-32602);
    expect((await client.request('tools/call', { arguments: {} })).error?.code).toBe(-32602);
  });

  it('mapea los exit codes del script: 1 y 2 son isError con su salida', async () => {
    const client = start(ws);
    await initialize(client);
    const missing = await client.call('sdd_use', { unit: specId, cycle: 'cycle-09' });
    expect(missing.isError).toBe(true);
    expect(missing.structuredContent.ok).toBe(false);
    expect(text(missing)).toMatch(/^\[exit 1\]/);
    const usage = await client.call('sdd_task_start', { spec: 'nope-spec', cycle: 'cycle-01', task: 'TASK-001' });
    expect(usage.isError).toBe(true);
    expect(text(usage)).toMatch(/^\[exit 2: invalid arguments\]/);
    expect(usage.structuredContent.exitCode).toBe(2);
  });

  it('sdd_task_start usa el verbo fijo antes de los flags y sdd_format_check lee sin escribir', async () => {
    const client = start(ws);
    await initialize(client);
    const started = await client.call('sdd_task_start', { spec: specId, cycle: 'cycle-01', task: 'TASK-001', force: true });
    expect(started.isError, text(started)).toBe(false);
    const check = await client.call('sdd_format_check');
    expect(check.isError).toBe(false);
    expect(check.structuredContent.mode).toBe('check');
  });

  it('sdd_projects lista la sesión y el registro de máquina; sdd_status resume sin ejecutar validate', async () => {
    const client = start(ws);
    await initialize(client);
    const listed = await client.call('sdd_projects');
    expect(listed.structuredContent.projects).toEqual([
      { name: 'mcp-one', path: ws, kit_version: expect.any(String), source: 'session' },
      { name: 'mcp-two', path: ws2, kit_version: expect.any(String), source: 'machine' },
    ]);
    const status = await client.call('sdd_status');
    expect(status.isError).toBe(false);
    expect(text(status).split('\n').length).toBeLessThanOrEqual(40);
    expect(text(status)).toContain('project: mcp-one');
    expect(text(status)).toContain(`${specId} cycle-01 · full · tasks 0/1`);
    expect(text(status)).toContain('open fixes: 0');
    expect(text(status)).toContain('validate not run');
    expect(status.structuredContent.cycles).toHaveLength(1);
    expect(status.structuredContent.health.format).toBe('ok');
  });

  it('dos repos con catálogos distintos exponen las tools de cada uno', async () => {
    const one = start(ws);
    const two = start(ws2);
    await Promise.all([initialize(one), initialize(two)]);
    const namesOne = ((await one.request('tools/list')).result.tools as Json[]).map((tool) => tool.name);
    const namesTwo = ((await two.request('tools/list')).result.tools as Json[]).map((tool) => tool.name);
    expect(namesOne).toContain('sdd_release');
    expect(namesOne).not.toContain('sdd_format_dry');
    expect(namesTwo).toContain('sdd_format_dry');
    expect(namesTwo).not.toContain('sdd_release');

    expect((await one.call('sdd_format_dry')).rpcError.code).toBe(-32602);
    const viaName = await one.call('sdd_format_dry', { project: 'mcp-two' });
    expect(viaName.isError, text(viaName)).toBe(false);
    const viaPath = await one.call('sdd_status', { project: ws2 });
    expect(text(viaPath)).toContain('project: mcp-two');
  });

  it('con dos proyectos en la sesión pide project y lista los candidatos; uno desconocido da error', async () => {
    const client = start(ws, { CLAUDE_PROJECT_DIR: ws2 });
    await initialize(client);
    const ambiguous = await client.call('sdd_status');
    expect(ambiguous.rpcError.code).toBe(-32602);
    expect(ambiguous.rpcError.message).toContain('mcp-one');
    expect(ambiguous.rpcError.message).toContain('mcp-two');
    expect(text(await client.call('sdd_status', { project: ws2 }))).toContain('project: mcp-two');
    expect((await client.call('sdd_status', { project: 'nadie' })).rpcError.code).toBe(-32602);
    expect((await client.call('sdd_status', { project: '/tmp' })).rpcError.code).toBe(-32602);
  });

  it('sdd_context devuelve el paquete del rol y resuelve el único ciclo abierto', async () => {
    const client = start(ws);
    await initialize(client);
    const pack = await client.call('sdd_context', { role: 'implementor-back', spec: specId, cycle: 'cycle-01', unit: 'B-01' });
    expect(pack.isError, text(pack)).toBe(false);
    expect(text(pack)).toContain(`# Pack · ${specId} · cycle-01 · B-01 · implementor-back`);
    expect(pack.structuredContent).toEqual({ role: 'implementor-back', spec: specId, cycle: 'cycle-01', unit: 'B-01', bytes: expect.any(Number), lines: expect.any(Number) });
    const implicit = await client.call('sdd_context', { role: 'reviewer', spec: 'orders' });
    expect(implicit.isError, text(implicit)).toBe(false);
    expect(implicit.structuredContent.cycle).toBe('cycle-01');
    const unknownRole = await client.call('sdd_context', { role: 'nobody', spec: specId, cycle: 'cycle-01' });
    expect(unknownRole.isError).toBe(true);
    const noCycle = await client.call('sdd_context', { role: 'reviewer', spec: 'sin-ciclo' });
    expect(noCycle.isError).toBe(true);
  });

  it('resources: lista, plantilla y lectura de solo lectura dentro del repo', async () => {
    const client = start(ws);
    await initialize(client);
    const listed = (await client.request('resources/list')).result.resources as Json[];
    expect(listed.map((resource) => resource.uri)).toEqual(['sdd://mcp-one/global', 'sdd://mcp-one/specs', 'sdd://mcp-one/fixes', 'sdd://mcp-one/reservations']);
    const templates = (await client.request('resources/templates/list')).result.resourceTemplates as Json[];
    expect(templates[0].uriTemplate).toBe('sdd://mcp-one/specs/{spec}/cycles/{cycle}');

    const global = (await client.request('resources/read', { uri: 'sdd://mcp-one/global' })).result.contents[0];
    expect(global.mimeType).toBe('application/json');
    expect(JSON.parse(global.text).project).toBe('mcp-one');
    const specs = (await client.request('resources/read', { uri: 'sdd://mcp-one/specs' })).result.contents[0];
    expect(JSON.parse(specs.text).specs[0].id).toBe(specId);

    const cycle = (await client.request('resources/read', { uri: `sdd://mcp-one/specs/${specId}/cycles/cycle-01` })).result.contents as Json[];
    expect(cycle.map((item) => item.uri.split('/').pop())).toEqual(['cycle.json', 'tasks.json', 'functional.md', 'planner.md', 'architect.md']);
    expect(cycle.find((item) => item.uri.endsWith('.md')).mimeType).toBe('text/markdown');

    expect((await client.request('resources/read', { uri: 'sdd://mcp-one/reservations' })).error?.code).toBe(-32002);
    expect((await client.request('resources/read', { uri: 'sdd://mcp-one/specs/..%2F..%2Fx/cycles/cycle-01' })).error?.code).toBe(-32602);
    expect((await client.request('resources/read', { uri: `sdd://mcp-one/specs/${specId}/cycles/cycle-09` })).error?.code).toBe(-32002);
    expect((await client.request('resources/read', { uri: 'file:///etc/passwd' })).error?.code).toBe(-32602);
    expect((await client.request('resources/read', { uri: 'sdd://mcp-one/unknown' })).error?.code).toBe(-32002);
  });

  it('cierra limpio cuando el cliente cierra stdin con una llamada en vuelo', async () => {
    const client = start(ws);
    await initialize(client);
    const inflight = client.request('tools/call', { name: 'sdd_validate', arguments: {} });
    const code = await client.close();
    expect(code).toBe(0);
    expect((await inflight).result.isError).toBe(false);
  });

  it('sdd:validate valida el catálogo: error de schema falla, un script de package.json que falta solo avisa', async () => {
    const catalogPath = sdd(ws2, 'commands.json');
    const packagePath = join(ws2, 'package.json');
    const catalog = await fs.readJSON(catalogPath);
    const pkg = await fs.readJSON(packagePath);
    const validate = () => spawnSync('node', [sdd(ws2, 'scripts/validate-sdd.mjs')], { encoding: 'utf8', cwd: ws2 });
    try {
      const clean = validate();
      expect(clean.status, clean.stdout + clean.stderr).toBe(0);
      expect(clean.stdout + clean.stderr).not.toContain('commands.json');

      const { 'sdd:pack': _pack, ...rest } = pkg.scripts;
      await fs.writeJSON(packagePath, { ...pkg, scripts: rest }, { spaces: 2 });
      const warned = validate();
      expect(warned.status, warned.stdout + warned.stderr).toBe(0);
      expect(warned.stdout + warned.stderr).toContain('commands.json: package.json has no script "sdd:pack"');
      await fs.writeJSON(packagePath, pkg, { spaces: 2 });

      await fs.writeJSON(catalogPath, { ...catalog, commands: [{ ...catalog.commands[0], script: '../escape.mjs' }] }, { spaces: 2 });
      const broken = validate();
      expect(broken.status).toBe(1);
      expect(broken.stdout + broken.stderr).toContain('commands.json');
    } finally {
      await fs.writeJSON(catalogPath, catalog, { spaces: 2 });
      await fs.writeJSON(packagePath, pkg, { spaces: 2 });
    }
  });

  it('B7: project como ruta absoluta solo resuelve proyectos conocidos y sus worktrees; nunca corre scripts ajenos', async () => {
    const evil = join(parent, 'evil');
    await miniProject(evil, 'evil', [], { 'validate-sdd.mjs': PWNED_SCRIPT, 'sdd-format.mjs': PWNED_SCRIPT, 'sdd-merge.mjs': PWNED_SCRIPT });
    const main = join(parent, 'wt-main');
    await miniProject(main, 'wt-main', [], {});
    await copyServer(sdd(main, 'scripts'));
    await fs.writeFile(join(main, 'README.md'), 'x\n');
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    git(main, 'init', '-q');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'init');
    const feature = join(parent, 'wt-feature');
    git(main, 'worktree', 'add', '-q', feature, '-b', 'feature');
    await miniProject(join(feature, 'nested'), 'nested', [], { 'validate-sdd.mjs': PWNED_SCRIPT });
    const spoof = join(parent, 'spoof');
    await miniProject(spoof, 'spoof', [], { 'validate-sdd.mjs': PWNED_SCRIPT });
    await fs.writeFile(join(spoof, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'wt-feature')}\n`);

    const client = start(main);
    await initialize(client);
    for (const target of [evil, join(evil, 'sdd'), join(feature, 'nested'), spoof]) {
      const refused = await client.call('sdd_validate', { project: target });
      expect(refused.rpcError?.code, target).toBe(-32602);
      expect(refused.rpcError.message).toContain('not a known SDD project');
      expect(refused.rpcError.message).toContain('wt-main');
    }
    expect((await client.call('sdd_status', { project: evil })).rpcError.code).toBe(-32602);
    expect((await client.request('resources/read', { uri: `sdd://${encodeURIComponent(evil)}/global` })).error?.code).toBe(-32602);
    expect(existsSync(join(evil, 'PWNED'))).toBe(false);
    expect(existsSync(join(feature, 'nested', 'PWNED'))).toBe(false);
    expect(existsSync(join(spoof, 'PWNED'))).toBe(false);

    const viaWorktree = await client.call('sdd_status', { project: join(feature, 'sdd') });
    expect(viaWorktree.isError, text(viaWorktree)).toBe(false);
    expect(text(viaWorktree)).toContain(`project: wt-main (${feature})`);
  });

  it('M11: sin proyecto por defecto, tools/list publica la unión de catálogos conocidos y sdd_context', async () => {
    const several = start(ws, { CLAUDE_PROJECT_DIR: ws2 });
    await initialize(several);
    const names = ((await several.request('tools/list')).result.tools as Json[]).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['sdd_release', 'sdd_format_dry', 'sdd_validate', 'sdd_projects', 'sdd_status', 'sdd_context']));
    expect(new Set(names).size).toBe(names.length);
    const lacking = await several.call('sdd_release', { project: 'mcp-two', list: true });
    expect(lacking.rpcError.code).toBe(-32602);
    expect(lacking.rpcError.message).toContain('Unknown tool "sdd_release" in mcp-two');

    const machine = start(ws, {}, { server: join(machineServer, 'sdd-mcp.mjs'), cwd: parent });
    await initialize(machine);
    const machineNames = ((await machine.request('tools/list')).result.tools as Json[]).map((tool) => tool.name);
    expect(machineNames).toEqual(expect.arrayContaining(['sdd_format_dry', 'sdd_validate', 'sdd_gate', 'sdd_context', 'sdd_status']));
    expect(machineNames).not.toContain('sdd_release');
    expect((await machine.call('sdd_validate')).rpcError.code).toBe(-32602);
    const viaName = await machine.call('sdd_format_dry', { project: 'mcp-two' });
    expect(viaName.isError, text(viaName)).toBe(false);
  });

  it('M12: el timeout detiene el árbol entero (SIGTERM al grupo, SIGKILL tras la gracia) y lo informa', async () => {
    const client = start(ops);
    await initialize(client);
    const began = Date.now();
    const result = await client.call('sdd_zz_hold_short', { tag: 'short' });
    expect(Date.now() - began).toBeLessThan(8_000);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('timed out after 1 s');
    const pid = Number(readFileSync(join(ops, 'short.pid'), 'utf8'));
    expect(await waitFor(() => !alive(pid), 5_000)).toBe(true);
  });

  it('M12: notifications/cancelled detiene el hijo de ese pedido y no responde por él', async () => {
    const client = start(ops);
    await initialize(client);
    rmSync(join(ops, 'cancel.pid'), { force: true });
    client.raw(JSON.stringify({ jsonrpc: '2.0', id: 'hold-1', method: 'tools/call', params: { name: 'sdd_zz_hold', arguments: { tag: 'cancel' } } }));
    expect(await waitFor(() => existsSync(join(ops, 'cancel.pid')))).toBe(true);
    const pid = Number(readFileSync(join(ops, 'cancel.pid'), 'utf8'));
    client.notify('notifications/cancelled', { requestId: 'hold-1', reason: 'user' });
    expect(await waitFor(() => !alive(pid), 6_000)).toBe(true);
    await sleep(300);
    expect((await client.request('ping')).result).toEqual({});
    expect(client.stdout.some((line) => JSON.parse(line).id === 'hold-1')).toBe(false);
  });

  it('M12: SIGTERM, EPIPE y el cierre de stdin (tras la gracia) detienen los hijos en vuelo antes de salir', async () => {
    const scenarios: [string, (client: Client) => void][] = [
      ['sigterm', (client) => client.child.kill('SIGTERM')],
      ['stdin', (client) => client.child.stdin.end()],
      ['epipe', (client) => {
        client.child.stdout.destroy();
        client.raw(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' }));
      }],
    ];
    for (const [tag, stop] of scenarios) {
      const client = start(ops);
      await initialize(client);
      rmSync(join(ops, `${tag}.pid`), { force: true });
      void client.request('tools/call', { name: 'sdd_zz_hold', arguments: { tag } });
      expect(await waitFor(() => existsSync(join(ops, `${tag}.pid`))), tag).toBe(true);
      const pid = Number(readFileSync(join(ops, `${tag}.pid`), 'utf8'));
      stop(client);
      const code = await Promise.race([client.exited, sleep(12_000).then(() => 'hung')]);
      expect(code, tag).toBe(0);
      expect(await waitFor(() => !alive(pid), 3_000), tag).toBe(true);
    }
  }, 60_000);

  it('respuestas: objeto JSON solo en structuredContent, resumen de una línea más la marca SDD-BIND; tope de texto', async () => {
    const client = start(ops);
    await initialize(client);
    const echoed = await client.call('sdd_zz_echo', { note: '- primer punto\n- segundo' });
    expect(echoed.isError, text(echoed)).toBe(false);
    expect(echoed.structuredContent.argv).toEqual(['--note=- primer punto\n- segundo', '--json']);
    expect(echoed.structuredContent.marker).toBe('SDD-BIND fix=FIX-x-001 worktree=%2Ftmp');
    const lines = text(echoed).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('nested.id=X-1');
    expect(lines[0]).not.toContain('"argv"');
    expect(lines[1]).toBe('SDD-BIND fix=FIX-x-001 worktree=%2Ftmp');

    const spaced = await client.call('sdd_zz_echo_spaced', { note: '-x' });
    expect(spaced.isError).toBe(true);
    expect(text(spaced)).toContain('must not start with "-"');

    const big = await client.call('sdd_zz_big');
    expect(text(big).length).toBeLessThan(51_000);
    expect(text(big)).toContain('[truncated: 150000 more characters not shown]');

    const legacy = start(ops);
    await legacy.request('initialize', { protocolVersion: '2025-03-26' });
    const full = await legacy.call('sdd_zz_echo', { note: 'x' });
    expect(text(full)).toContain('"argv"');
    expect(text(full)).toMatch(/^SDD-BIND fix=FIX-x-001/m);
  });

  it('sdd_fix_open acepta una descripción en markdown que empieza con guion y rechaza títulos multilínea', async () => {
    const client = start(ws);
    await initialize(client);
    const description = '- --type=HOTFIX no es un flag\n- segundo punto';
    const opened = await client.call('sdd_fix_open', { spec: 'orders', title: 'Descripción con viñetas', type: 'FIX', severity: 'low', author: 'eburgos', description });
    expect(opened.isError, text(opened)).toBe(false);
    const entry = JSON.parse(readFileSync(sdd(ws, 'fixes.json'), 'utf8')).fixes.find((fix: { id: string }) => fix.id === opened.structuredContent.fix.id);
    expect(entry.type).toBe('FIX');
    expect(JSON.stringify(entry)).toContain('--type=HOTFIX no es un flag');
    const multiline = await client.call('sdd_fix_open', { spec: 'orders', title: 'uno\ndos', type: 'FIX', severity: 'low' });
    expect(multiline.isError).toBe(true);
    expect(text(multiline)).toContain('title: does not match');
  });

  it('JSON-RPC: devuelve el id legible sin jsonrpc, responde id null y acepta lotes solo en 2025-03-26', async () => {
    const modern = start(ops);
    await initialize(modern);
    modern.raw(JSON.stringify({ id: 7, method: 'ping' }));
    modern.raw(JSON.stringify({ jsonrpc: '2.0', id: null, method: 'ping' }));
    modern.raw(JSON.stringify([{ jsonrpc: '2.0', id: 8, method: 'ping' }]));
    await modern.request('ping');
    const replies = modern.stdout.map((line) => JSON.parse(line));
    expect(replies).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 7, error: expect.objectContaining({ code: -32600 }) }),
      expect.objectContaining({ id: null, error: expect.objectContaining({ code: -32600 }) }),
    ]));
    expect(replies.filter((reply) => reply.id === null)).toHaveLength(2);

    const legacy = start(ops);
    await legacy.request('initialize', { protocolVersion: '2025-03-26' });
    legacy.raw(JSON.stringify([{ jsonrpc: '2.0', id: 11, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 12, method: 'nope' }]));
    legacy.raw('[]');
    await legacy.request('ping');
    const batch = legacy.stdout.map((line) => JSON.parse(line)).find(Array.isArray);
    expect(batch).toEqual([{ jsonrpc: '2.0', id: 11, result: {} }, expect.objectContaining({ id: 12, error: expect.objectContaining({ code: -32601 }) })]);
    expect(legacy.stdout.map((line) => JSON.parse(line)).some((reply) => !Array.isArray(reply) && reply.error?.code === -32600)).toBe(true);
  });

  it('tools/list: destructiveHint en los que borran estado y un tamaño acotado', async () => {
    const client = start(ws);
    await initialize(client);
    const response = await client.request('tools/list');
    const tools = response.result.tools as Json[];
    expect(tools.filter((tool) => tool.annotations.destructiveHint).map((tool) => tool.name)).toEqual(['sdd_reserve_release', 'sdd_reserve_prune', 'sdd_release']);
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThan(19_500);
  });

  it('sdd_status informa el estado real de los merge drivers con el formato nuevo y el viejo', async () => {
    const { describeDrivers } = await import(pathToFileURL(join(KIT_SCRIPTS, 'lib/mcp-status.mjs')).href);
    expect(describeDrivers({ repository: true, drivers: { 'sdd-json': true, 'sdd-generated': false }, attributes: true })).toBe('not registered sdd-generated (sdd_merge_drivers_install)');
    const modern = { repository: true, drivers: { a: false, b: true }, states: { a: 'outdated', b: 'ok' }, attributes: true, node: false, ok: false };
    expect(describeDrivers(modern)).toBe('outdated a (sdd_merge_drivers_install); node not in the PATH git runs (text merge fallback)');
    expect(describeDrivers({ repository: true, drivers: { a: true }, states: { a: 'ok' }, attributes: true, node: true, ok: true })).toBe('ok');
    expect(describeDrivers(null)).toBe('could not check');
  });

  it('--help y --version no abren el protocolo', async () => {
    const run = (arg: string) =>
      new Promise<string>((done) => {
        const child = spawn('node', [sdd(ws, 'scripts/sdd-mcp.mjs'), arg], { cwd: ws });
        let out = '';
        child.stdout.on('data', (chunk) => (out += chunk));
        child.on('close', () => done(out));
      });
    expect(await run('--help')).toContain('MCP server of the SDD kit');
    expect(await run('--version')).toMatch(/^\d+\.\d+\.\d+/);
  });
});
