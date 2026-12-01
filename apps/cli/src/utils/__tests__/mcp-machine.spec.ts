import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Json = any;

const SCRIPTS = resolve(__dirname, '../../../templates/sdd/scripts');
const lib = (name: string) => import(pathToFileURL(join(SCRIPTS, 'lib', name)).href);

let machine: Json;
let harness: Json;

beforeAll(async () => {
  machine = await lib('mcp-machine.mjs');
  harness = await lib('mcp-user-harness.mjs');
});

const write = (file: string, text: string) => {
  mkdirSync(resolve(file, '..'), { recursive: true });
  writeFileSync(file, text);
};

describe('mcp-machine: rutas y decisión', () => {
  it('machineHome sigue SDD_HARNESS_HOME, luego SDD_USER_HOME y al final el home del sistema', () => {
    expect(machine.machineHome({ SDD_HARNESS_HOME: '/x/machine', SDD_USER_HOME: '/x/user' })).toBe(resolve('/x/machine'));
    expect(machine.machineHome({ SDD_USER_HOME: '/x/user' })).toBe(resolve('/x/user/.sdd-harness'));
    expect(machine.machineHome({}).endsWith('.sdd-harness')).toBe(true);
    expect(machine.userHome({ SDD_USER_HOME: '/x/user' })).toBe(resolve('/x/user'));
  });

  it('compara versiones de forma numérica', () => {
    expect(machine.compareVersions('0.26.0', '0.25.9')).toBe(1);
    expect(machine.compareVersions('0.9.0', '0.10.0')).toBe(-1);
    expect(machine.compareVersions('1.0', '1.0.0')).toBe(0);
  });

  it('ordena las prerelease por precedencia semver', () => {
    expect(machine.compareVersions('0.26.0-rc.1', '0.26.0')).toBe(-1);
    expect(machine.compareVersions('0.26.0', '0.26.0-rc.1')).toBe(1);
    expect(machine.compareVersions('0.26.0-alpha', '0.26.0-alpha.1')).toBe(-1);
    expect(machine.compareVersions('0.26.0-beta.2', '0.26.0-beta.11')).toBe(-1);
    expect(machine.compareVersions('0.26.0-rc.1', '0.26.0-beta.11')).toBe(1);
    expect(machine.compareVersions('0.26.0-rc.1', '0.25.9')).toBe(1);
    expect(machine.compareVersions('0.26.0+build.5', '0.26.0')).toBe(0);
  });

  describe('config.json', () => {
    let home: string;
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'mcp-machine-cfg-'));
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

    it('sin archivo la decisión es null y no se crea nada al leer', () => {
      expect(machine.readMachineConfig(home).decision).toBeNull();
      expect(existsSync(join(home, 'config.json'))).toBe(false);
    });

    it('guarda la decisión con la fecha, en JSON canónico, y conserva claves ajenas', () => {
      write(join(home, 'config.json'), '{"mine":1}');
      machine.setDecision(home, 'accepted');
      const text = readFileSync(join(home, 'config.json'), 'utf8');
      const doc = JSON.parse(text);
      expect(doc).toMatchObject({ mine: 1, user_registration: 'accepted' });
      expect(Number.isNaN(Date.parse(doc.decided_at))).toBe(false);
      expect(text).toBe(`${JSON.stringify(doc, null, 2)}\n`);
      expect(machine.readMachineConfig(home).decision).toBe('accepted');
      machine.setDecision(home, 'declined');
      expect(machine.readMachineConfig(home).decision).toBe('declined');
    });

    it('rechaza una decisión desconocida y trata un archivo roto como sin decisión', () => {
      expect(() => machine.setDecision(home, 'maybe')).toThrow(/accepted, declined/);
      write(join(home, 'config.json'), '{ nope');
      expect(machine.readMachineConfig(home).decision).toBeNull();
      machine.setDecision(home, 'declined');
      expect(machine.readMachineConfig(home).decision).toBe('declined');
    });
  });
});

describe('mcp-machine: copia versionada del servidor', () => {
  let work: string;
  let home: string;
  let scripts: string;

  const kit = (dir: string, kitVersion: string | null, marker: string) => {
    const root = join(work, dir);
    const scriptsDir = join(root, 'sdd', 'scripts');
    write(join(scriptsDir, 'sdd-mcp.mjs'), `import { a } from './lib/a.mjs';\nimport('./lib/c.mjs');\nexport const marker = '${marker}';\n`);
    write(join(scriptsDir, 'lib', 'a.mjs'), `import { b } from './b.mjs';\nexport { x } from '../shared.mjs';\n`);
    write(join(scriptsDir, 'lib', 'b.mjs'), 'export const b = 1;\n');
    write(join(scriptsDir, 'lib', 'c.mjs'), 'export const c = 1;\n');
    write(join(scriptsDir, 'shared.mjs'), 'export const x = 1;\n');
    write(join(scriptsDir, 'lib', 'unrelated.mjs'), 'export const u = 1;\n');
    write(join(scriptsDir, 'other.mjs'), 'export const o = 1;\n');
    if (kitVersion) write(join(root, 'sdd', 'kit.json'), JSON.stringify({ kit_version: kitVersion }));
    return scriptsDir;
  };

  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-machine-srv-')));
    home = join(work, 'home');
    scripts = kit('kit-old', '0.25.0', 'old');
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it('calcula los archivos del servidor leyendo los import relativos, sin arrastrar el resto del kit', () => {
    expect(machine.serverFiles(scripts)).toEqual(['lib/a.mjs', 'lib/b.mjs', 'lib/c.mjs', 'sdd-mcp.mjs', 'shared.mjs']);
  });

  it('en el kit real incluye el servidor, sus libs y la resolución de máquina, y nada de los demás scripts', () => {
    const files: string[] = machine.serverFiles(SCRIPTS);
    for (const needed of ['sdd-mcp.mjs', 'lib/mcp-server.mjs', 'lib/mcp-projects.mjs', 'lib/mcp-machine.mjs', 'lib/registry-format.mjs', 'lib/mcp-status.mjs']) {
      expect(files, needed).toContain(needed);
    }
    expect(files).not.toContain('validate-sdd.mjs');
    expect(files).not.toContain('sdd-mcp-setup.mjs');
  });

  it('instala, es idempotente, sube de versión y nunca baja', () => {
    const first = machine.installServer(scripts, { home });
    expect(first).toEqual({ action: 'installed', version: '0.25.0' });
    expect(existsSync(join(home, 'mcp', 'server', 'lib', 'b.mjs'))).toBe(true);
    expect(existsSync(join(home, 'mcp', 'server', 'other.mjs'))).toBe(false);
    expect(JSON.parse(readFileSync(join(home, 'mcp', 'server', 'server.json'), 'utf8'))).toEqual({ kit_version: '0.25.0' });
    expect(machine.readMachineConfig(home).server_version).toBe('0.25.0');
    expect(machine.installedServer(home)).toMatchObject({ installed: true, version: '0.25.0' });

    expect(machine.installServer(scripts, { home }).action).toBe('kept');

    const newer = kit('kit-new', '0.26.0', 'new');
    expect(machine.installServer(newer, { home })).toEqual({ action: 'upgraded', version: '0.26.0' });
    expect(readFileSync(join(home, 'mcp', 'server', 'sdd-mcp.mjs'), 'utf8')).toContain("'new'");

    expect(machine.installServer(scripts, { home })).toEqual({ action: 'kept', version: '0.26.0' });
    expect(readFileSync(join(home, 'mcp', 'server', 'sdd-mcp.mjs'), 'utf8')).toContain("'new'");
    expect(existsSync(join(home, 'mcp', 'server.tmp'))).toBe(false);
    expect(existsSync(join(home, 'mcp', 'server.old'))).toBe(false);
  });

  it('usa la versión indicada cuando el origen no trae kit.json y reinstala si falta el punto de entrada', () => {
    const bare = kit('kit-bare', null, 'bare');
    expect(machine.installServer(bare, { home, kitVersion: '0.27.0' })).toEqual({ action: 'installed', version: '0.27.0' });
    rmSync(join(home, 'mcp', 'server', 'sdd-mcp.mjs'));
    expect(machine.installedServer(home).installed).toBe(false);
    expect(machine.installServer(bare, { home, kitVersion: '0.27.0' }).action).toBe('installed');
  });

  it('con la misma versión, una copia incompleta o alterada se reinstala y los restos de procesos muertos se barren', () => {
    machine.installServer(scripts, { home });
    rmSync(join(home, 'mcp', 'server', 'lib', 'b.mjs'));
    expect(machine.installServer(scripts, { home })).toEqual({ action: 'repaired', version: '0.25.0' });
    expect(existsSync(join(home, 'mcp', 'server', 'lib', 'b.mjs'))).toBe(true);

    writeFileSync(join(home, 'mcp', 'server', 'lib', 'a.mjs'), 'export const tampered = 1;\n');
    expect(machine.installServer(scripts, { home }).action).toBe('repaired');
    expect(machine.installServer(scripts, { home }).action).toBe('kept');

    mkdirSync(join(home, 'mcp', 'server.tmp-999999-abcd'), { recursive: true });
    mkdirSync(join(home, 'mcp', 'server.old'), { recursive: true });
    mkdirSync(join(home, 'mcp', `server.tmp-${process.pid}-beef`), { recursive: true });
    rmSync(join(home, 'mcp', 'server', 'lib', 'c.mjs'));
    machine.installServer(scripts, { home });
    expect(readdirSync(join(home, 'mcp')).sort()).toEqual(['server']);
  });

  it('recupera el lock que dejó un proceso muerto y no deja el suyo', () => {
    write(join(home, '.lock'), '999999-dead');
    expect(machine.installServer(scripts, { home }).action).toBe('installed');
    expect(existsSync(join(home, '.lock'))).toBe(false);
    expect(readdirSync(home).filter((name) => name.startsWith('.lock'))).toEqual([]);
  });

  it('veinte instalaciones y registros en paralelo desde dos kits dejan una copia completa y los dos proyectos', async () => {
    const other = kit('kit-twin', '0.25.0', 'twin');
    const projects = ['p-one', 'p-two'].map((name) => {
      const root = join(work, name);
      write(join(root, 'sdd', 'global.json'), JSON.stringify({ project: name }));
      write(join(root, 'sdd', 'kit.json'), JSON.stringify({ kit_version: '0.25.0' }));
      return root;
    });
    const url = pathToFileURL(join(SCRIPTS, 'lib', 'mcp-machine.mjs')).href;
    const script = `const m = await import(process.argv[1]); m.installServer(process.argv[2], { home: process.argv[3] }); m.recordProject(process.argv[4], { home: process.argv[3] }); m.writeMachineConfig(process.argv[3], { ['k' + process.argv[5]]: 1 });`;
    const runs = Array.from({ length: 20 }, (_, index) =>
      new Promise<number | null>((done) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script, url, index % 2 ? other : scripts, home, projects[index % 2]!, String(index)], { stdio: 'ignore' });
        child.on('exit', (code) => done(code));
      }),
    );
    expect(await Promise.all(runs)).toEqual(Array(20).fill(0));

    const server = join(home, 'mcp', 'server');
    const source = readFileSync(join(server, 'sdd-mcp.mjs'), 'utf8').includes("'twin'") ? other : scripts;
    for (const file of machine.serverFiles(source) as string[]) {
      expect(readFileSync(join(server, file), 'utf8'), file).toBe(readFileSync(join(source, file), 'utf8'));
    }
    expect(readdirSync(join(home, 'mcp'))).toEqual(['server']);
    expect(JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).projects.map((entry: Json) => entry.name).sort()).toEqual(['p-one', 'p-two']);
    const config = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
    expect(Object.keys(config).filter((key) => /^k\d+$/.test(key))).toHaveLength(20);
    expect(existsSync(join(home, '.lock'))).toBe(false);
  });

  it('removeServer borra la copia y la versión registrada, pero no la decisión', () => {
    machine.setDecision(home, 'accepted');
    machine.installServer(scripts, { home });
    expect(machine.removeServer(home)).toBe(true);
    expect(existsSync(join(home, 'mcp'))).toBe(false);
    const config = machine.readMachineConfig(home);
    expect(config.server_version).toBeNull();
    expect(config.decision).toBe('accepted');
    expect(machine.removeServer(home)).toBe(false);
  });
});

describe('mcp-machine: registro de proyectos', () => {
  let work: string;
  let home: string;

  const project = (name: string, kitVersion = '0.26.0', withKit = true) => {
    const root = join(work, name);
    write(join(root, 'sdd', 'global.json'), JSON.stringify({ project: name }));
    if (withKit) write(join(root, 'sdd', 'kit.json'), JSON.stringify({ kit_version: kitVersion }));
    return root;
  };

  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-machine-prj-')));
    home = join(work, 'home');
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it('registra por ruta real con nombre, versión del kit y última vez visto, sin duplicar', () => {
    const one = project('one');
    const two = project('two', '0.25.0');
    const first = machine.recordProject(one, { home, now: new Date('2026-12-01T10:00:00Z') });
    expect(first).toEqual({ name: 'one', path: one, kit_version: '0.26.0', last_seen: '2026-12-01T10:00:00.000Z' });
    machine.recordProject(two, { home });
    machine.recordProject(one, { home, now: new Date('2026-12-02T10:00:00Z') });
    const doc = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8'));
    expect(doc.projects.map((entry: Json) => entry.name).sort()).toEqual(['one', 'two']);
    expect(doc.projects.find((entry: Json) => entry.name === 'one').last_seen).toBe('2026-12-02T10:00:00.000Z');
    expect(readFileSync(join(home, 'projects.json'), 'utf8')).toBe(`${JSON.stringify(doc, null, 2)}\n`);
  });

  it('al escribir purga las entradas cuya ruta ya no existe', () => {
    const one = project('one');
    write(join(home, 'projects.json'), JSON.stringify({ projects: [{ name: 'gone', path: join(work, 'gone') }, { name: 'rel', path: 'relative/path' }, { name: 'one', path: one }] }));
    machine.recordProject(project('two'), { home });
    const names = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).projects.map((entry: Json) => entry.name);
    expect(names).toEqual(['one', 'two']);
  });

  it('no registra carpetas que no son un repo con kit instalado', () => {
    expect(machine.recordProject(join(work, 'missing'), { home })).toBeNull();
    expect(machine.recordProject(project('nokit', '1.0.0', false), { home })).toBeNull();
    expect(existsSync(join(home, 'projects.json'))).toBe(false);
  });

  it('knownProjects descarta las rutas que ya no tienen sdd/ y acepta formas viejas del registro', () => {
    const alive = project('alive');
    write(join(home, 'projects.json'), JSON.stringify({ projects: [{ name: 'alive', path: alive }, { path: join(work, 'gone') }, alive, { root: alive }, 7] }));
    const known = machine.knownProjects(home);
    expect(known.map((entry: Json) => entry.path)).toEqual([alive, alive, alive]);
    write(join(home, 'projects.json'), '{ broken');
    expect(machine.knownProjects(home)).toEqual([]);
  });
});

describe.skipIf(process.platform === 'win32')('mcp-user-harness: registro a nivel usuario', () => {
  let work: string;
  let userHome: string;
  let machineDir: string;
  let bin: string;
  let log: string;
  let state: string;

  const ctx = (platform: NodeJS.Platform = process.platform, pathValue = `${bin}:/usr/bin:/bin`) =>
    harness.makeContext({
      platform,
      env: {
        PATH: pathValue,
        SDD_USER_HOME: userHome,
        SDD_HARNESS_HOME: machineDir,
        FAKE_CLAUDE_LOG: log,
        FAKE_CLAUDE_STATE: state,
        APPDATA: join(userHome, 'AppData', 'Roaming'),
      },
    });
  const entry = () => join(machineDir, 'mcp', 'server', 'sdd-mcp.mjs');
  const claudeCalls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

  const fakeClaude = `#!/bin/sh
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

  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-user-')));
    userHome = join(work, 'user');
    machineDir = join(work, 'machine');
    bin = join(work, 'bin');
    log = join(work, 'claude.log');
    state = join(work, 'claude.state');
    mkdirSync(userHome, { recursive: true });
    write(join(bin, 'claude'), fakeClaude);
    chmodSync(join(bin, 'claude'), 0o755);
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const byId = (results: Json[], id: string) => results.find((item) => item.harness === id);

  it('sin ningún arnés en la máquina todo es absent y no se escribe nada', () => {
    const results = harness.registerUser(ctx(process.platform, join(work, 'empty')));
    expect(results.map((item: Json) => [item.harness, item.state])).toEqual([['claude', 'absent'], ['gemini', 'absent'], ['antigravity', 'absent'], ['vscode', 'absent'], ['codex', 'absent']]);
    expect(existsSync(join(userHome, '.gemini'))).toBe(false);
    expect(claudeCalls()).toEqual([]);
  });

  describe('Claude Code', () => {
    it('registra con claude mcp add --scope user, es idempotente y desregistra con claude mcp remove', () => {
      const first = byId(harness.registerUser(ctx()), 'claude');
      expect(first).toMatchObject({ state: 'registered', changed: true });
      expect(claudeCalls()).toContain(`mcp add --scope user sdd -- node ${entry()}`);

      const adds = () => claudeCalls().filter((line) => line.startsWith('mcp add')).length;
      const second = byId(harness.registerUser(ctx()), 'claude');
      expect(second.state).toBe('registered');
      expect(second.changed).toBeUndefined();
      expect(adds()).toBe(1);
      expect(byId(harness.userStates(ctx()), 'claude').state).toBe('registered');

      const removed = byId(harness.unregisterUser(ctx()), 'claude');
      expect(removed).toMatchObject({ state: 'missing', changed: true });
      expect(claudeCalls()).toContain('mcp remove --scope user sdd');
      expect(byId(harness.userStates(ctx()), 'claude').state).toBe('missing');
    });

    it('no pisa un servidor sdd propio del usuario ni uno de otro alcance', () => {
      write(state, 'User\n/somewhere/else.mjs\n');
      const own = byId(harness.registerUser(ctx()), 'claude');
      expect(own.state).toBe('broken');
      expect(own.detail).toContain('own');
      expect(claudeCalls().some((line) => line.startsWith('mcp add'))).toBe(false);
      expect(byId(harness.unregisterUser(ctx()), 'claude').state).toBe('broken');
      expect(claudeCalls().some((line) => line.startsWith('mcp remove'))).toBe(false);

      write(state, `Project\n${entry()}\n`);
      expect(byId(harness.userStates(ctx()), 'claude').state).toBe('missing');
    });

    it('un claude que falla deja un aviso y no lanza', () => {
      write(join(bin, 'claude'), '#!/bin/sh\nif [ "$1" = "--version" ]; then exit 0; fi\nif [ "$1 $2" = "mcp get" ]; then exit 1; fi\necho "boom" >&2\nexit 3\n');
      const result = byId(harness.registerUser(ctx()), 'claude');
      expect(result.state).toBe('broken');
      expect(result.detail).toContain('claude mcp add failed');
    });

    const scopedClaude = (addReply: string, removeReply: string) => `#!/bin/sh
printf '%s|%s|%s|%s|%s\\n' "$*" "$PWD" "$HOME" "$USERPROFILE" "$CLAUDE_CONFIG_DIR" >> "$FAKE_CLAUDE_LOG"
if [ "$1" = "--version" ]; then exit 0; fi
if [ "$1 $2" = "mcp get" ]; then
  if [ -f "$PWD/.mcp.json" ]; then printf 'sdd:\\n  Scope: Project config (shared via .mcp.json)\\n  Args: sdd/scripts/sdd-mcp.mjs\\n'; exit 0; fi
  [ -f "$FAKE_CLAUDE_STATE" ] || { echo "No MCP server found with name: sdd" >&2; exit 1; }
  printf 'sdd:\\n  Scope: User config (available in all your projects)\\n  Args: %s\\n' "$(cat "$FAKE_CLAUDE_STATE")"; exit 0
fi
if [ "$1 $2" = "mcp add" ]; then ${addReply}; fi
if [ "$1 $2" = "mcp remove" ]; then ${removeReply}; fi
exit 64
`;
    const fields = () => claudeCalls().map((line) => line.split('|'));

    it('corre claude desde la carpeta de máquina (fuera de cualquier proyecto) y con el home redirigido', () => {
      write(join(bin, 'claude'), scopedClaude('printf "%s" "$8" > "$FAKE_CLAUDE_STATE"; exit 0', 'rm -f "$FAKE_CLAUDE_STATE"; exit 0'));
      mkdirSync(machineDir, { recursive: true });
      const context = harness.makeContext({
        platform: process.platform,
        env: { PATH: `${bin}:/usr/bin:/bin`, HOME: '/real/home', CLAUDE_CONFIG_DIR: '/real/home/.claude', SDD_USER_HOME: userHome, SDD_HARNESS_HOME: machineDir, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_STATE: state },
      });
      expect(byId(harness.registerUser(context), 'claude')).toMatchObject({ state: 'registered', changed: true });
      for (const [, cwd, home, profile, configDir] of fields()) {
        expect(realpathSync(cwd!)).toBe(realpathSync(machineDir));
        expect([home, profile, configDir]).toEqual([userHome, userHome, join(userHome, '.claude')]);
      }
      expect(byId(harness.unregisterUser(context), 'claude')).toMatchObject({ state: 'missing', changed: true });

      rmSync(log);
      harness.userStates(ctx());
      expect(fields().every((row) => row[4] === '')).toBe(true);
    });

    it('un "already exists" de claude mcp add cuenta como registrado solo si la entrada de usuario es la del kit', () => {
      write(join(bin, 'claude'), scopedClaude('echo "MCP server sdd already exists in user config" >&2; exit 1', 'exit 0'));
      write(join(userHome, '.claude.json'), JSON.stringify({ mcpServers: { sdd: { type: 'stdio', command: 'node', args: [entry()] } } }));
      expect(byId(harness.registerUser(ctx()), 'claude')).toEqual({ harness: 'claude', state: 'registered' });

      write(join(userHome, '.claude.json'), JSON.stringify({ mcpServers: { sdd: { command: 'python', args: ['x.py'] } } }));
      const foreign = byId(harness.registerUser(ctx()), 'claude');
      expect(foreign.state).toBe('broken');
      expect(foreign.detail).toContain('already has');
    });

    it('si claude mcp remove falla por otra cosa que «not found» avisa que el servidor debe quedarse', () => {
      write(state, entry());
      write(join(bin, 'claude'), scopedClaude('exit 0', 'echo "EACCES: permission denied" >&2; exit 1'));
      expect(byId(harness.unregisterUser(ctx()), 'claude')).toMatchObject({ state: 'broken', keepsServer: true });

      write(join(bin, 'claude'), scopedClaude('exit 0', 'echo "No MCP server found with name: sdd" >&2; exit 1'));
      expect(byId(harness.unregisterUser(ctx()), 'claude')).toEqual({ harness: 'claude', state: 'missing' });
    });
  });

  describe('Windows', () => {
    it('invoca claude.cmd por cmd.exe escapando los metacaracteres y claude.exe sin shell', () => {
      const winBin = join(work, 'win bin');
      write(join(winBin, 'claude.cmd'), '@echo off\r\n');
      const args = ['mcp', 'add', '--', 'node', 'C:\\Users\\Ana & Juan\\100%\\x^y|z.mjs'];
      const invocation = harness.claudeInvocation(harness.makeContext({ platform: 'win32', env: { Path: `C:\\nope;${winBin}`, ComSpec: 'C:\\Windows\\cmd.exe' } }), args);
      expect(invocation.command).toBe('C:\\Windows\\cmd.exe');
      expect(invocation.options).toEqual({ windowsVerbatimArguments: true });
      expect(invocation.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
      const line = invocation.args[3] as string;
      expect(line).toContain('^^^"C:\\Users\\Ana^^^ ^^^&^^^ Juan\\100^^^%\\x^^^^y^^^|z.mjs^^^"');
      expect(line.replace(/\^./g, '')).not.toMatch(/[&|%]/);

      write(join(winBin, 'claude.exe'), '');
      const direct = harness.claudeInvocation(harness.makeContext({ platform: 'win32', env: { PATH: winBin } }), args);
      expect(direct).toEqual({ command: join(winBin, 'claude.exe'), args, options: {} });
      expect(harness.claudeInvocation(harness.makeContext({ platform: 'win32', env: { PATH: join(work, 'none') } }), args)).toBeNull();
    });

    it('con SDD_USER_HOME el directorio de VS Code sale del home redirigido antes que de %APPDATA%', () => {
      const redirected = join(userHome, 'AppData', 'Roaming', 'Code', 'User');
      mkdirSync(redirected, { recursive: true });
      const context = harness.makeContext({ platform: 'win32', env: { PATH: join(work, 'none'), SDD_USER_HOME: userHome, SDD_HARNESS_HOME: machineDir, APPDATA: join(work, 'real-appdata') } });
      expect(byId(harness.registerUser(context), 'vscode')).toMatchObject({ state: 'registered', changed: true });
      expect(existsSync(join(redirected, 'mcp.json'))).toBe(true);
      expect(existsSync(join(work, 'real-appdata'))).toBe(false);
    });
  });

  describe('Gemini CLI / Antigravity', () => {
    const settings = () => join(userHome, '.gemini', 'settings.json');

    it('agrega mcpServers.sdd conservando el resto y lo quita sin tocar lo demás', () => {
      write(settings(), JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }));
      const registered = byId(harness.registerUser(ctx()), 'gemini');
      expect(registered).toMatchObject({ state: 'registered', changed: true });
      const doc = JSON.parse(readFileSync(settings(), 'utf8'));
      expect(doc.theme).toBe('dark');
      expect(doc.mcpServers.other).toEqual({ command: 'x' });
      expect(doc.mcpServers.sdd).toEqual({ command: 'node', args: [entry()] });

      expect(byId(harness.registerUser(ctx()), 'gemini').changed).toBeUndefined();
      const removed = byId(harness.unregisterUser(ctx()), 'gemini');
      expect(removed).toMatchObject({ state: 'missing', changed: true });
      expect(JSON.parse(readFileSync(settings(), 'utf8'))).toEqual({ theme: 'dark', mcpServers: { other: { command: 'x' } } });
    });

    it('crea settings.json si el directorio existe pero el archivo no, y deja intactos los rotos y los propios', () => {
      mkdirSync(join(userHome, '.gemini'), { recursive: true });
      expect(byId(harness.registerUser(ctx()), 'gemini').state).toBe('registered');
      expect(existsSync(settings())).toBe(true);

      write(settings(), '{ "mcpServers": ');
      const broken = byId(harness.registerUser(ctx()), 'gemini');
      expect(broken.state).toBe('broken');
      expect(readFileSync(settings(), 'utf8')).toBe('{ "mcpServers": ');

      write(settings(), JSON.stringify({ mcpServers: { sdd: { command: 'mine' } } }));
      expect(byId(harness.registerUser(ctx()), 'gemini').state).toBe('broken');
      expect(JSON.parse(readFileSync(settings(), 'utf8')).mcpServers.sdd).toEqual({ command: 'mine' });
    });

    const antigravityConfig = () => join(userHome, '.gemini', 'config', 'mcp_config.json');

    it('Antigravity: sin ~/.gemini/config ni ~/.gemini/antigravity queda absent aunque exista ~/.gemini', () => {
      mkdirSync(join(userHome, '.gemini'), { recursive: true });
      expect(byId(harness.registerUser(ctx()), 'antigravity').state).toBe('absent');
      expect(existsSync(antigravityConfig())).toBe(false);
    });

    it('Antigravity: registra en ~/.gemini/config/mcp_config.json conservando el resto, idempotente y reversible', () => {
      write(antigravityConfig(), JSON.stringify({ mcpServers: { other: { serverUrl: 'https://x' } }, extra: 1 }));
      expect(byId(harness.registerUser(ctx()), 'antigravity')).toMatchObject({ state: 'registered', changed: true });
      const doc = JSON.parse(readFileSync(antigravityConfig(), 'utf8'));
      expect(doc.extra).toBe(1);
      expect(doc.mcpServers.sdd).toEqual({ command: 'node', args: [entry()] });
      expect(byId(harness.registerUser(ctx()), 'antigravity').changed).toBeUndefined();
      expect(byId(harness.userStates(ctx()), 'antigravity').state).toBe('registered');
      expect(byId(harness.unregisterUser(ctx()), 'antigravity')).toMatchObject({ state: 'missing', changed: true });
      expect(JSON.parse(readFileSync(antigravityConfig(), 'utf8'))).toEqual({ mcpServers: { other: { serverUrl: 'https://x' } }, extra: 1 });
    });

    it('Antigravity: con solo ~/.gemini/antigravity crea config/mcp_config.json; los rotos y los propios quedan intactos', () => {
      mkdirSync(join(userHome, '.gemini', 'antigravity'), { recursive: true });
      expect(byId(harness.registerUser(ctx()), 'antigravity').state).toBe('registered');
      expect(existsSync(antigravityConfig())).toBe(true);

      write(antigravityConfig(), '{ // comment\n "mcpServers": {} }');
      expect(byId(harness.registerUser(ctx()), 'antigravity').state).toBe('broken');
      expect(readFileSync(antigravityConfig(), 'utf8')).toBe('{ // comment\n "mcpServers": {} }');

      write(antigravityConfig(), JSON.stringify({ mcpServers: { sdd: { command: 'mine' } } }));
      expect(byId(harness.registerUser(ctx()), 'antigravity').state).toBe('broken');
      expect(JSON.parse(readFileSync(antigravityConfig(), 'utf8')).mcpServers.sdd).toEqual({ command: 'mine' });
    });
  });

  describe('VS Code (Copilot)', () => {
    const userDir = (platform: NodeJS.Platform, flavor = 'Code') =>
      ({
        darwin: join(userHome, 'Library', 'Application Support', flavor, 'User'),
        linux: join(userHome, '.config', flavor, 'User'),
        win32: join(userHome, 'AppData', 'Roaming', flavor, 'User'),
      } as Record<string, string>)[platform] as string;

    it.each(['darwin', 'linux', 'win32'] as NodeJS.Platform[])('registra servers.sdd con type stdio en el directorio de usuario de %s', (platform) => {
      const dir = userDir(platform);
      mkdirSync(dir, { recursive: true });
      write(join(dir, 'mcp.json'), JSON.stringify({ servers: { keep: { command: 'k' } }, inputs: [] }));
      const registered = byId(harness.registerUser(ctx(platform)), 'vscode');
      expect(registered).toMatchObject({ state: 'registered', changed: true });
      const doc = JSON.parse(readFileSync(join(dir, 'mcp.json'), 'utf8'));
      expect(doc.servers.sdd).toEqual({ type: 'stdio', command: 'node', args: [entry()] });
      expect(doc.servers.keep).toEqual({ command: 'k' });
      expect(doc.inputs).toEqual([]);
      expect(byId(harness.unregisterUser(ctx(platform)), 'vscode').state).toBe('missing');
      expect(JSON.parse(readFileSync(join(dir, 'mcp.json'), 'utf8')).servers.sdd).toBeUndefined();
    });

    it('cubre también Insiders y avisa si alguno de los dos está roto', () => {
      const stable = userDir(process.platform);
      const insiders = userDir(process.platform, 'Code - Insiders');
      mkdirSync(stable, { recursive: true });
      mkdirSync(insiders, { recursive: true });
      write(join(insiders, 'mcp.json'), '{ nope');
      const result = byId(harness.registerUser(ctx()), 'vscode');
      expect(result.state).toBe('broken');
      expect(JSON.parse(readFileSync(join(stable, 'mcp.json'), 'utf8')).servers.sdd.args).toEqual([entry()]);
      expect(readFileSync(join(insiders, 'mcp.json'), 'utf8')).toBe('{ nope');
    });
  });

  describe('Codex CLI', () => {
    const config = () => join(userHome, '.codex', 'config.toml');
    const block = () => `[mcp_servers.sdd]\ncommand = "node"\nargs = ["${entry().replaceAll('\\', '\\\\')}"]\n`;

    it('agrega el bloque al final y al quitar deja el archivo byte a byte como estaba', () => {
      const original = 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "x"\nargs = ["y"]\n';
      write(config(), original);
      expect(byId(harness.registerUser(ctx()), 'codex')).toMatchObject({ state: 'registered', changed: true });
      expect(readFileSync(config(), 'utf8')).toBe(`${original}\n${block()}`);
      expect(byId(harness.registerUser(ctx()), 'codex').changed).toBeUndefined();
      expect(readFileSync(config(), 'utf8')).toBe(`${original}\n${block()}`);

      expect(byId(harness.unregisterUser(ctx()), 'codex')).toMatchObject({ state: 'missing', changed: true });
      expect(readFileSync(config(), 'utf8')).toBe(original);
    });

    it('crea config.toml si el directorio existe, y quita el bloque del medio sin tocar los vecinos', () => {
      mkdirSync(join(userHome, '.codex'), { recursive: true });
      harness.registerUser(ctx());
      expect(readFileSync(config(), 'utf8')).toBe(block());

      write(config(), `a = 1\n\n${block()}\n[mcp_servers.after]\ncommand = "z"\n`);
      expect(byId(harness.userStates(ctx()), 'codex').state).toBe('registered');
      harness.unregisterUser(ctx());
      expect(readFileSync(config(), 'utf8')).toBe('a = 1\n\n[mcp_servers.after]\ncommand = "z"\n');
    });

    it('respeta un bloque sdd propio, sus subtablas y los archivos ilegibles', () => {
      const own = '[mcp_servers.sdd]\ncommand = "mine"\nargs = ["x"]\n';
      write(config(), own);
      const custom = byId(harness.registerUser(ctx()), 'codex');
      expect(custom.state).toBe('broken');
      expect(readFileSync(config(), 'utf8')).toBe(own);
      expect(byId(harness.unregisterUser(ctx()), 'codex').state).toBe('broken');
      expect(readFileSync(config(), 'utf8')).toBe(own);

      const withSubtable = `${own}\n[mcp_servers.sdd.env]\nK = "v"\n`;
      write(config(), withSubtable);
      expect(byId(harness.registerUser(ctx()), 'codex').state).toBe('broken');
      expect(readFileSync(config(), 'utf8')).toBe(withSubtable);

      rmSync(config());
      mkdirSync(config());
      const unreadable = byId(harness.registerUser(ctx()), 'codex');
      expect(unreadable.state).toBe('broken');
      expect(unreadable.detail).toContain('left as is');
    });

    it('conserva los saltos de línea CRLF del archivo', () => {
      write(config(), 'a = 1\r\n');
      harness.registerUser(ctx());
      expect(readFileSync(config(), 'utf8')).toBe(`a = 1\r\n\r\n[mcp_servers.sdd]\r\ncommand = "node"\r\nargs = ["${entry()}"]\r\n`);
      harness.unregisterUser(ctx());
      expect(readFileSync(config(), 'utf8')).toBe('a = 1\r\n');
    });

    it.each([
      ['tabla inline bajo [mcp_servers]', 'model = "o3"\n\n[mcp_servers]\nsdd = { command = "python", args = ["x.py"] }\n'],
      ['claves punteadas en la raíz', 'mcp_servers.sdd.command = "python"\n'],
      ['clave citada punteada bajo [mcp_servers]', '[mcp_servers]\n"sdd".command = "python"\n'],
      ['mcp_servers como tabla inline', 'mcp_servers = { other = { command = "x" } }\n'],
      ['encabezado con comentario y bloque ajeno', '[mcp_servers.sdd] # mine\ncommand = "python"\n'],
      ['bloque duplicado', '[mcp_servers.sdd]\ncommand = "a"\n[mcp_servers."sdd"]\ncommand = "b"\n'],
      ['array de tablas', '[[mcp_servers.sdd]]\ncommand = "a"\n'],
    ])('detecta sdd en cualquier forma (%s): broken con pista y sin escribir', (_name, text) => {
      write(config(), text);
      for (const action of ['registerUser', 'unregisterUser', 'userStates']) {
        const outcome = byId(harness[action](ctx()), 'codex');
        expect(outcome.state, action).toBe('broken');
        expect(outcome.detail).toContain('kept as is');
      }
      expect(readFileSync(config(), 'utf8')).toBe(text);
    });

    it('reconoce la entrada propia con encabezado comentado, con espacios o citado y no la duplica', () => {
      const args = `args = ["${entry()}"]`;
      for (const header of ['[mcp_servers.sdd]  # kit', '  [ mcp_servers . "sdd" ]', "[mcp_servers.'sdd']"]) {
        const text = `a = 1\n\n${header}\ncommand = "node"\n${args}\n`;
        write(config(), text);
        expect(byId(harness.registerUser(ctx()), 'codex')).toEqual({ harness: 'codex', state: 'registered' });
        expect(readFileSync(config(), 'utf8')).toBe(text);
      }
      expect(byId(harness.unregisterUser(ctx()), 'codex').state).toBe('missing');
      expect(readFileSync(config(), 'utf8')).toBe('a = 1\n');
    });

    it('una línea de un array multilínea no se toma por encabezado de tabla', () => {
      const text = 'servers = [\n  ["mcp_servers"]\n]\nsdd = 1\n';
      write(config(), text);
      expect(byId(harness.registerUser(ctx()), 'codex')).toMatchObject({ state: 'registered', changed: true });
      expect(readFileSync(config(), 'utf8')).toBe(`${text}\n${block()}`);
    });

    it('al quitar se detiene en un encabezado indentado y conserva comentarios del siguiente bloque', () => {
      const own = `[mcp_servers.sdd]\ncommand = "node"\nargs = ["${entry()}"]\n`;
      write(config(), `${own}  [profiles.work]\n  model = "o3"\n`);
      harness.unregisterUser(ctx());
      expect(readFileSync(config(), 'utf8')).toBe('  [profiles.work]\n  model = "o3"\n');

      write(config(), `${own}\n# my profile, keep!\n[profiles.work]\nmodel = "o3"\n`);
      harness.unregisterUser(ctx());
      expect(readFileSync(config(), 'utf8')).toBe('\n# my profile, keep!\n[profiles.work]\nmodel = "o3"\n');

      const foreignKey = `${own}keep = 1\n[profiles.work]\n`;
      write(config(), foreignKey);
      expect(byId(harness.unregisterUser(ctx()), 'codex').state).toBe('broken');
      expect(readFileSync(config(), 'utf8')).toBe(foreignKey);
    });

    it('actualiza la entrada propia que apunta a otra copia de máquina, conservando CRLF', () => {
      const stale = 'a = 1\r\n\r\n[mcp_servers.sdd]\r\ncommand = "node"\r\nargs = ["/old/home/.sdd-harness/mcp/server/sdd-mcp.mjs"]\r\n';
      write(config(), stale);
      expect(byId(harness.userStates(ctx()), 'codex').state).toBe('missing');
      expect(byId(harness.registerUser(ctx()), 'codex')).toMatchObject({ state: 'registered', changed: true });
      expect(readFileSync(config(), 'utf8')).toBe(stale.replace('/old/home/.sdd-harness/mcp/server/sdd-mcp.mjs', entry()));
    });
  });
});
