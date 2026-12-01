import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { resolve, join } from 'node:path';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import fs from 'fs-extra';

import { generateSDD } from '../sdd.generator.js';

type Json = any;

const REPO_ROOT = resolve(__dirname, '../../..');

const FAKE_CLAUDE = `#!/bin/sh
echo "$@" >> "$FAKE_CLAUDE_LOG"
if [ "$1" = "--version" ]; then echo "9.9.9 (Claude Code)"; exit 0; fi
if [ "$1 $2" = "mcp get" ]; then
  [ -f "$FAKE_CLAUDE_STATE" ] || { echo "No MCP server found with name: $3" >&2; exit 1; }
  printf 'sdd:\\n  Scope: %s config\\n  Type: stdio\\n  Command: node\\n  Args: %s\\n' "$(sed -n 1p "$FAKE_CLAUDE_STATE")" "$(sed -n 2p "$FAKE_CLAUDE_STATE")"
  exit 0
fi
if [ "$1 $2" = "mcp add" ]; then printf 'User\\n%s\\n' "$8" > "$FAKE_CLAUDE_STATE"; exit 0; fi
if [ "$1 $2" = "mcp remove" ]; then rm -f "$FAKE_CLAUDE_STATE"; exit 0; fi
exit 64
`;

const CODEX_ORIGINAL = 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "x"\nargs = ["y"]\n';

describe.skipIf(process.platform === 'win32')('instalación de máquina del MCP sdd (integration)', () => {
  let parent: string;
  let ws: string;
  let ws2: string;
  let userHome: string;
  let machineDir: string;
  let bin: string;
  let claudeLog: string;
  let claudeState: string;
  let kitVersion: string;

  const sdd = (root: string, rel: string) => join(root, 'sdd', ...rel.split('/'));
  const env = (extra: Record<string, string> = {}) => ({
    ...process.env,
    HOME: userHome,
    SDD_USER_HOME: userHome,
    SDD_HARNESS_HOME: machineDir,
    PATH: `${bin}:${process.env['PATH']}`,
    FAKE_CLAUDE_LOG: claudeLog,
    FAKE_CLAUDE_STATE: claudeState,
    CLAUDE_PROJECT_DIR: '',
    GEMINI_PROJECT_DIR: '',
    SDD_RTK_SKIP_INSTALL: '1',
    ...extra,
  });
  const node = (root: string, script: string, args: string[] = [], extra: Record<string, string> = {}, cwd = root) => {
    const run = spawnSync('node', [sdd(root, `scripts/${script}`), ...args], { cwd, env: env(extra), encoding: 'utf8' });
    return { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' };
  };
  const setup = (args: string[], root = ws, extra: Record<string, string> = {}) => node(root, 'sdd-mcp-setup.mjs', args, extra);
  const status = (root = ws) => JSON.parse(setup(['--status', '--json'], root).stdout) as Json;
  const setupAgents = (root = ws) => spawnSync('bash', [sdd(root, 'scripts/setup-agents.sh')], { cwd: root, env: env(), encoding: 'utf8' });

  const vscodeDir = () =>
    process.platform === 'darwin' ? join(userHome, 'Library', 'Application Support', 'Code', 'User') : join(userHome, '.config', 'Code', 'User');
  const geminiFile = () => join(userHome, '.gemini', 'settings.json');
  const antigravityFile = () => join(userHome, '.gemini', 'config', 'mcp_config.json');
  const codexFile = () => join(userHome, '.codex', 'config.toml');
  const vscodeFile = () => join(vscodeDir(), 'mcp.json');
  const entry = () => join(machineDir, 'mcp', 'server', 'sdd-mcp.mjs');
  const claudeCalls = () => (existsSync(claudeLog) ? readFileSync(claudeLog, 'utf8').trim().split('\n').filter(Boolean) : []);
  const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Json;
  const userStates = (doc: Json) => Object.fromEntries(doc.user.map((item: Json) => [item.harness, item.state]));

  beforeAll(async () => {
    parent = realpathSync(mkdtempSync(resolve(tmpdir(), 'harness mcp machine ')));
    ws = join(parent, 'work-one');
    ws2 = join(parent, 'work-two');
    bin = join(parent, 'bin');
    await fs.ensureDir(ws);
    await generateSDD(ws, {
      projectName: 'mcp-machine-one', description: 'Workspace used to exercise the machine install of the MCP.', packageScope: '@mcp-machine',
      apps: [{ name: 'demo-api', type: 'nestjs' }], libs: [], services: [], sddProfile: 'solo',
    }, { mergePackageJson: true });
    await fs.ensureDir(resolve(ws, 'node_modules'));
    for (const dep of ['ajv', 'ajv-formats', 'fast-deep-equal', 'fast-uri', 'json-schema-traverse', 'require-from-string']) {
      const src = resolve(REPO_ROOT, 'node_modules', dep);
      if (fs.existsSync(src)) await fs.ensureSymlink(src, resolve(ws, 'node_modules', dep));
    }
    await fs.copy(ws, ws2);
    const global = await fs.readJSON(sdd(ws2, 'global.json'));
    await fs.writeJSON(sdd(ws2, 'global.json'), { ...global, project: 'mcp-machine-two' }, { spaces: 2 });
    kitVersion = (await fs.readJSON(sdd(ws, 'kit.json'))).kit_version;
    await fs.ensureDir(bin);
    writeFileSync(join(bin, 'claude'), FAKE_CLAUDE);
    chmodSync(join(bin, 'claude'), 0o755);
  }, 180_000);

  beforeEach(async () => {
    userHome = join(parent, 'user');
    machineDir = join(parent, 'machine');
    claudeLog = join(parent, 'claude.log');
    claudeState = join(parent, 'claude.state');
    for (const target of [userHome, machineDir, claudeLog, claudeState]) rmSync(target, { recursive: true, force: true });
    mkdirSync(join(userHome, '.gemini', 'config'), { recursive: true });
    mkdirSync(join(userHome, '.codex'), { recursive: true });
    mkdirSync(vscodeDir(), { recursive: true });
    writeFileSync(codexFile(), CODEX_ORIGINAL);
    await fs.writeJSON(sdd(ws, 'tools.json'), { rtk: { enabled: true }, sdd_mcp: { enabled: true } });
    node(ws, 'sdd-mcp-setup.mjs', ['--project', '--quiet']);
  });

  afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
  });

  it('sin decisión, setup-agents solo registra el proyecto y no toca nada fuera del repo', () => {
    const run = setupAgents();
    expect(run.status).toBe(0);
    expect(existsSync(machineDir)).toBe(false);
    expect(existsSync(geminiFile())).toBe(false);
    expect(existsSync(antigravityFile())).toBe(false);
    expect(existsSync(vscodeFile())).toBe(false);
    expect(readFileSync(codexFile(), 'utf8')).toBe(CODEX_ORIGINAL);
    expect(claudeCalls()).toEqual([]);
  });

  it('--status antes de instalar: decisión pendiente, nada instalado y los arneses presentes sin registrar', () => {
    const before = status();
    expect(before.machine).toMatchObject({ decision: null, installed: false, responds: null });
    expect(before.server.ok).toBe(true);
    expect(userStates(before)).toEqual({ claude: 'missing', gemini: 'missing', antigravity: 'missing', vscode: 'missing', codex: 'missing' });
    expect(before.projects).toBe(0);
    expect(setup(['--status']).status).toBe(0);
  });

  it('--install copia el servidor, registra en cada arnés presente, anota el proyecto y es idempotente', () => {
    const run = setup(['--install']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('server installed');
    expect(readJson(join(machineDir, 'config.json'))).toMatchObject({ user_registration: 'accepted', server_version: kitVersion });
    expect(existsSync(entry())).toBe(true);
    expect(existsSync(join(machineDir, 'mcp', 'server', 'lib', 'mcp-server.mjs'))).toBe(true);
    expect(existsSync(join(machineDir, 'mcp', 'server', 'validate-sdd.mjs'))).toBe(false);

    expect(claudeCalls()).toContain(`mcp add --scope user sdd -- node ${entry()}`);
    expect(readJson(geminiFile()).mcpServers.sdd).toEqual({ command: 'node', args: [entry()] });
    expect(readJson(antigravityFile()).mcpServers.sdd).toEqual({ command: 'node', args: [entry()] });
    expect(readJson(vscodeFile()).servers.sdd).toEqual({ type: 'stdio', command: 'node', args: [entry()] });
    expect(readFileSync(codexFile(), 'utf8')).toBe(`${CODEX_ORIGINAL}\n[mcp_servers.sdd]\ncommand = "node"\nargs = ["${entry()}"]\n`);
    expect(readJson(join(machineDir, 'projects.json')).projects).toEqual([
      expect.objectContaining({ name: 'mcp-machine-one', path: ws, kit_version: kitVersion }),
    ]);

    const adds = () => claudeCalls().filter((line) => line.startsWith('mcp add')).length;
    const geminiBefore = readFileSync(geminiFile(), 'utf8');
    const again = setup(['--install']);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('server kept');
    expect(adds()).toBe(1);
    expect(readFileSync(geminiFile(), 'utf8')).toBe(geminiBefore);
  });

  it('--status después de instalar informa decisión, versión, que el servidor responde y el registro por arnés', () => {
    setup(['--install']);
    const after = status();
    expect(after.machine).toMatchObject({ decision: 'accepted', server_version: kitVersion, installed: true, responds: true });
    expect(userStates(after)).toEqual({ claude: 'registered', gemini: 'registered', antigravity: 'registered', vscode: 'registered', codex: 'registered' });
    expect(after.projects).toBe(1);
    const text = setup(['--status']);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain(`decision accepted · server v${kitVersion} · answers initialize`);
    expect(text.stdout).toContain('user codex: registered');
  });

  it('--status devuelve 1 si el servidor instalado en la máquina no responde', () => {
    setup(['--install']);
    writeFileSync(entry(), 'process.exit(3);\n');
    const broken = setup(['--status', '--machine']);
    expect(broken.status).toBe(1);
    expect(broken.stdout).toContain('does not answer');
  });

  it('setup-agents repara solo cuando la decisión es accepted: re-registra lo que falta y actualiza el registro de proyectos', async () => {
    setup(['--install']);
    const doc = readJson(geminiFile());
    delete doc.mcpServers.sdd;
    await fs.writeJSON(geminiFile(), doc);
    writeFileSync(codexFile(), CODEX_ORIGINAL);
    rmSync(claudeState);
    const lastSeen = () => readJson(join(machineDir, 'projects.json')).projects[0].last_seen as string;
    const seenBefore = lastSeen();

    const run = setupAgents();
    expect(run.status).toBe(0);
    expect(readJson(geminiFile()).mcpServers.sdd.args).toEqual([entry()]);
    expect(readFileSync(codexFile(), 'utf8')).toContain('[mcp_servers.sdd]');
    expect(existsSync(claudeState)).toBe(true);
    expect(lastSeen() >= seenBefore).toBe(true);
    expect(userStates(status())).toEqual({ claude: 'registered', gemini: 'registered', antigravity: 'registered', vscode: 'registered', codex: 'registered' });
  });

  it('--repair sube la copia si la del kit es más nueva y nunca la baja', async () => {
    setup(['--install']);
    const meta = join(machineDir, 'mcp', 'server', 'server.json');
    await fs.writeJSON(meta, { kit_version: '0.0.1' });
    const upgraded = setup(['--project', '--repair']);
    expect(upgraded.stdout).toContain('server upgraded');
    expect(readJson(meta).kit_version).toBe(kitVersion);

    await fs.writeJSON(meta, { kit_version: '99.0.0' });
    writeFileSync(entry(), '// newer copy\nprocess.exit(0);\n');
    const kept = setup(['--project', '--repair']);
    expect(kept.status).toBe(0);
    expect(readJson(meta).kit_version).toBe('99.0.0');
    expect(readFileSync(entry(), 'utf8')).toContain('newer copy');
  });

  it('--uninstall deshace lo de máquina, deja los archivos del usuario como estaban y no se repara solo', () => {
    setup(['--install']);
    const run = setup(['--uninstall']);
    expect(run.status).toBe(0);
    expect(existsSync(join(machineDir, 'mcp'))).toBe(false);
    expect(readJson(join(machineDir, 'config.json')).user_registration).toBe('declined');
    expect(claudeCalls()).toContain('mcp remove --scope user sdd');
    expect(existsSync(claudeState)).toBe(false);
    expect(readFileSync(codexFile(), 'utf8')).toBe(CODEX_ORIGINAL);
    expect(readJson(geminiFile()).mcpServers).toEqual({});
    expect(readJson(vscodeFile()).servers).toEqual({});
    expect(readJson(join(ws, '.mcp.json')).mcpServers.sdd).toBeDefined();

    expect(setupAgents().status).toBe(0);
    expect(existsSync(join(machineDir, 'mcp'))).toBe(false);
    expect(readFileSync(codexFile(), 'utf8')).toBe(CODEX_ORIGINAL);
    expect(setup(['--uninstall']).status).toBe(0);
  });

  it('--decision guarda la respuesta sin instalar y con declined --repair no hace nada', () => {
    expect(setup(['--decision', 'declined']).status).toBe(0);
    expect(status().machine).toMatchObject({ decision: 'declined', installed: false });
    const repair = setup(['--project', '--repair', '--quiet']);
    expect(repair.status).toBe(0);
    expect(repair.stdout).toBe('');
    expect(existsSync(join(machineDir, 'mcp'))).toBe(false);
    const invalid = setup(['--decision', 'maybe']);
    expect(invalid.status).toBe(2);
    expect(setup(['--install', '--uninstall']).status).toBe(2);
  });

  it('un fallo de registro no bloquea: avisa en una línea y el servidor igual queda copiado', () => {
    writeFileSync(geminiFile(), '{ "mcpServers": ');
    const run = setup(['--install']);
    expect(run.status).toBe(0);
    expect(run.stderr).toMatch(/user gemini: .*left as is/);
    expect(readFileSync(geminiFile(), 'utf8')).toBe('{ "mcpServers": ');
    expect(existsSync(entry())).toBe(true);
    expect(userStates(status())['claude']).toBe('registered');
  });

  it('el servidor de máquina resuelve dos proyectos desde un cwd fuera de ambos', () => {
    setup(['--install']);
    expect(setup(['--project', '--repair', '--quiet'], ws2).status).toBe(0);
    expect(readJson(join(machineDir, 'projects.json')).projects.map((item: Json) => item.name).sort()).toEqual(['mcp-machine-one', 'mcp-machine-two']);

    const talk = (cwd: string, requests: Json[]) => {
      const lines = [{ method: 'initialize', params: { protocolVersion: '2025-06-18' } }, ...requests].map((request, index) =>
        JSON.stringify({ jsonrpc: '2.0', id: index + 1, ...request }),
      );
      const run = spawnSync('node', [entry()], { cwd, env: env(), encoding: 'utf8', input: `${lines.join('\n')}\n` });
      expect(run.stderr).toBe('');
      return run.stdout.trim().split('\n').map((line) => JSON.parse(line) as Json).sort((a, b) => a.id - b.id);
    };

    const outside = talk(parent, [
      { method: 'tools/list' },
      { method: 'tools/call', params: { name: 'sdd_projects', arguments: {} } },
      { method: 'tools/call', params: { name: 'sdd_status', arguments: { project: 'mcp-machine-two' } } },
      { method: 'tools/call', params: { name: 'sdd_status', arguments: {} } },
    ]);
    expect(outside[0].result.serverInfo).toEqual({ name: 'sdd', version: kitVersion });
    expect(outside[1].result.tools.map((tool: Json) => tool.name)).toEqual(expect.arrayContaining(['sdd_gate', 'sdd_validate', 'sdd_projects', 'sdd_status', 'sdd_context']));
    const listed = outside[2].result.structuredContent.projects as Json[];
    expect(listed.map((item) => [item.name, item.source]).sort()).toEqual([['mcp-machine-one', 'machine'], ['mcp-machine-two', 'machine']]);
    expect(outside[3].result.isError).toBe(false);
    expect(outside[3].result.content[0].text).toContain('project: mcp-machine-two');
    expect(outside[4].error.message).toContain('mcp-machine-one');
    expect(outside[4].error.message).toContain('mcp-machine-two');

    const inside = talk(ws2, [{ method: 'tools/list' }]);
    const names = inside[1].result.tools.map((tool: Json) => tool.name) as string[];
    expect(names).toContain('sdd_gate');
    expect(names).toContain('sdd_status');

    const version = spawnSync('node', [entry(), '--version'], { cwd: parent, env: env(), encoding: 'utf8' });
    expect(version.stdout.trim()).toBe(kitVersion);
  });

  it('veinte --install en paralelo desde dos repos dejan un servidor completo que responde, un solo registro y los dos proyectos', async () => {
    const launch = (root: string, args: string[]) =>
      new Promise<number | null>((done) => {
        const child = spawn('node', [sdd(root, 'scripts/sdd-mcp-setup.mjs'), ...args], { cwd: root, env: env(), stdio: 'ignore' });
        child.on('exit', (code) => done(code));
      });
    const codes = await Promise.all(Array.from({ length: 20 }, (_, index) => launch(index % 2 ? ws2 : ws, ['--install', '--quiet'])));
    expect(codes).toEqual(Array(20).fill(0));

    const server = join(machineDir, 'mcp', 'server');
    const scripts = sdd(ws, 'scripts');
    const { serverFiles } = await import(pathToFileURL(join(scripts, 'lib', 'mcp-machine.mjs')).href);
    for (const file of serverFiles(scripts) as string[]) {
      expect(readFileSync(join(server, file), 'utf8'), file).toBe(readFileSync(join(scripts, file), 'utf8'));
    }
    expect(readdirSync(join(machineDir, 'mcp'))).toEqual(['server']);
    const version = spawnSync('node', [entry(), '--version'], { cwd: parent, env: env(), encoding: 'utf8' });
    expect(version.stdout.trim()).toBe(kitVersion);
    expect(readFileSync(codexFile(), 'utf8').match(/\[mcp_servers\.sdd\]/g)).toHaveLength(1);
    expect(readJson(geminiFile()).mcpServers.sdd.args).toEqual([entry()]);
    expect(readJson(join(machineDir, 'projects.json')).projects.map((item: Json) => item.name).sort()).toEqual(['mcp-machine-one', 'mcp-machine-two']);

    rmSync(join(machineDir, 'projects.json'));
    const repairs = await Promise.all(Array.from({ length: 20 }, (_, index) => launch(index % 2 ? ws2 : ws, ['--project', '--repair', '--quiet'])));
    expect(repairs).toEqual(Array(20).fill(0));
    expect(readJson(join(machineDir, 'projects.json')).projects.map((item: Json) => item.name).sort()).toEqual(['mcp-machine-one', 'mcp-machine-two']);
  });

  it('--uninstall conserva el servidor si claude no pudo quitar la entrada de usuario', () => {
    setup(['--install']);
    const failing = join(parent, 'bin-failing');
    mkdirSync(failing, { recursive: true });
    writeFileSync(join(failing, 'claude'), FAKE_CLAUDE.replace('if [ "$1 $2" = "mcp remove" ]; then rm -f "$FAKE_CLAUDE_STATE"; exit 0; fi', 'if [ "$1 $2" = "mcp remove" ]; then echo "EACCES" >&2; exit 1; fi'));
    chmodSync(join(failing, 'claude'), 0o755);
    const run = setup(['--uninstall'], ws, { PATH: `${failing}:${process.env['PATH']}` });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain('server kept');
    expect(existsSync(entry())).toBe(true);
    expect(readJson(join(machineDir, 'config.json')).user_registration).toBe('declined');

    const retry = setup(['--uninstall']);
    expect(retry.status).toBe(0);
    expect(existsSync(join(machineDir, 'mcp'))).toBe(false);
    expect(existsSync(claudeState)).toBe(false);
  });

  describe('hook de la regla cero', () => {
    const hook = (extra: Record<string, string> = {}) => {
      const run = node(ws, 'rule-zero-hook.mjs', ['claude'], extra);
      expect(run.status).toBe(0);
      const context = run.stdout ? (JSON.parse(run.stdout).hookSpecificOutput.additionalContext as string) : '';
      return { context, line: context.split('\n').filter((item) => item.startsWith('MCP sdd:')).join('') };
    };

    it('muestra proyecto y máquina en una línea y sugiere instalar mientras no haya decisión', () => {
      const pending = hook();
      expect(pending.context).toContain('REGLA CERO');
      expect(pending.line).toBe('MCP sdd: proyecto ✓ · máquina ✗ · playbooks: skill sdd-kit → pnpm sdd:mcp --install');
      expect(pending.context.trimEnd().endsWith(pending.line)).toBe(true);
    });

    it('con la máquina instalada dice la versión y deja de sugerir; rechazado y apagado tienen su texto', () => {
      setup(['--install']);
      expect(hook().line).toBe(`MCP sdd: proyecto ✓ · máquina ✓ v${kitVersion} · playbooks: skill sdd-kit`);

      setup(['--uninstall']);
      expect(hook().line).toBe('MCP sdd: proyecto ✓ · máquina rechazado · playbooks: skill sdd-kit');

      rmSync(join(ws, '.mcp.json'));
      expect(hook().line).toContain('proyecto ✗');

      writeFileSync(sdd(ws, 'tools.json'), JSON.stringify({ rtk: { enabled: true }, sdd_mcp: { enabled: false } }));
      expect(hook().line).toBe('MCP sdd: apagado (pnpm sdd:mcp --enable)');
    });

    it('nunca falla ni hace ruido: carpeta de máquina ilegible o libs ausentes dejan solo el bloque', async () => {
      writeFileSync(join(parent, 'not-a-dir'), 'x');
      const unreadable = hook({ SDD_HARNESS_HOME: join(parent, 'not-a-dir') });
      expect(unreadable.context).toContain('REGLA CERO');
      expect(unreadable.line).toContain('máquina ✗');

      const lib = sdd(ws, 'scripts/lib');
      await fs.move(lib, `${lib}.off`);
      try {
        const bare = hook();
        expect(bare.context).toContain('REGLA CERO');
        expect(bare.line).toBe('');
      } finally {
        await fs.move(`${lib}.off`, lib);
      }
    });
  });

  describe('sdd:validate', () => {
    it('avisa en una línea si el interruptor está prendido y un archivo de arnés existe sin la entrada', async () => {
      const clean = node(ws, 'validate-sdd.mjs');
      expect(clean.status).toBe(0);
      expect(`${clean.stdout}${clean.stderr}`).not.toContain('sdd_mcp on but');

      await fs.writeJSON(join(ws, '.gemini', 'settings.json'), { mcpServers: {} });
      const warned = node(ws, 'validate-sdd.mjs');
      expect(warned.status).toBe(0);
      const lines = `${warned.stdout}${warned.stderr}`.split('\n').filter((line) => line.includes('sdd_mcp on but'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('.gemini/settings.json');
      expect(lines[0]).toContain('pnpm sdd:mcp --project');

      await fs.writeJSON(sdd(ws, 'tools.json'), { rtk: { enabled: true }, sdd_mcp: { enabled: false } });
      expect(`${node(ws, 'validate-sdd.mjs').stdout}`).not.toContain('sdd_mcp on but');
    });
  });
});
