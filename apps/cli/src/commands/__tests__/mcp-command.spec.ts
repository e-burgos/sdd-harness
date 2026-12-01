import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Json = any;

const prompts = vi.hoisted(() => ({
  confirm: vi.fn(),
  isCancel: (value: unknown) => typeof value === 'symbol',
  intro: vi.fn(),
  outro: vi.fn(),
  cancel: vi.fn(),
  note: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), message: vi.fn() },
}));
vi.mock('@clack/prompts', () => prompts);

const updateSDD = vi.hoisted(() => vi.fn());
vi.mock('../../generators/update.generator.js', () => ({ updateSDD }));

import { mcpCommand, mcpInstallCommand, mcpStatusCommand, mcpUninstallCommand } from '../mcp/index.js';
import { updateSddCommand } from '../update/sdd.js';
import { findSetupScript, offerMcpInstall, readMcpDecision, runMcpSetup } from '../../utils/mcp-machine.js';
import { getTemplatesDir } from '../../utils/fs.js';
import { version } from '../../version.js';

const FAKE_CLAUDE = `#!/bin/sh
echo "$@" >> "$FAKE_CLAUDE_LOG"
if [ "$1" = "--version" ]; then echo "9.9.9 (Claude Code)"; exit 0; fi
if [ "$1 $2" = "mcp get" ]; then
  [ -f "$FAKE_CLAUDE_STATE" ] || { echo "No MCP server found" >&2; exit 1; }
  printf 'sdd:\\n  Scope: %s config\\n  Args: %s\\n' "$(sed -n 1p "$FAKE_CLAUDE_STATE")" "$(sed -n 2p "$FAKE_CLAUDE_STATE")"
  exit 0
fi
if [ "$1 $2" = "mcp add" ]; then printf 'User\\n%s\\n' "$8" > "$FAKE_CLAUDE_STATE"; exit 0; fi
if [ "$1 $2" = "mcp remove" ]; then rm -f "$FAKE_CLAUDE_STATE"; exit 0; fi
exit 64
`;

describe.skipIf(process.platform === 'win32')('harness mcp', () => {
  const saved: Record<string, string | undefined> = {};
  let root: string;
  let outside: string;
  let userHome: string;
  let machineDir: string;
  let claudeState: string;

  const setEnv = (values: Record<string, string>) => {
    for (const [key, value] of Object.entries(values)) {
      if (!(key in saved)) saved[key] = process.env[key];
      process.env[key] = value;
    }
  };
  const entry = () => join(machineDir, 'mcp', 'server', 'sdd-mcp.mjs');
  const machineStatus = () => {
    const run = runMcpSetup(findSetupScript(outside), ['--status', '--json', '--machine'], { capture: true });
    return { status: run.status, doc: JSON.parse(run.stdout) as Json };
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-mcp-cmd-')));
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'bin', 'claude'), FAKE_CLAUDE);
    chmodSync(join(root, 'bin', 'claude'), 0o755);
  });

  beforeEach(() => {
    userHome = join(root, 'user');
    machineDir = join(root, 'machine');
    outside = join(root, 'elsewhere');
    claudeState = join(root, 'claude.state');
    for (const target of [userHome, machineDir, outside, claudeState, join(root, 'claude.log')]) rmSync(target, { recursive: true, force: true });
    mkdirSync(outside, { recursive: true });
    mkdirSync(userHome, { recursive: true });
    setEnv({
      SDD_USER_HOME: userHome,
      SDD_HARNESS_HOME: machineDir,
      HOME: userHome,
      PATH: `${join(root, 'bin')}:/usr/bin:/bin`,
      FAKE_CLAUDE_LOG: join(root, 'claude.log'),
      FAKE_CLAUDE_STATE: claudeState,
    });
    prompts.confirm.mockReset();
    updateSDD.mockReset();
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('expone install, status y uninstall', () => {
    expect(Object.keys(mcpCommand.subCommands as object)).toEqual(['install', 'status', 'uninstall']);
  });

  describe('qué script corre', () => {
    it('usa el del repo más cercano hacia arriba y, fuera de un repo, el del kit publicado', () => {
      const repo = join(root, 'repo');
      mkdirSync(join(repo, 'sdd', 'scripts'), { recursive: true });
      writeFileSync(join(repo, 'sdd', 'scripts', 'sdd-mcp-setup.mjs'), 'process.exit(0);\n');
      mkdirSync(join(repo, 'apps', 'demo', 'src'), { recursive: true });
      expect(findSetupScript(join(repo, 'apps', 'demo', 'src'))).toEqual({ script: join(repo, 'sdd', 'scripts', 'sdd-mcp-setup.mjs'), cwd: repo, inRepo: true });

      const bundled = findSetupScript(outside);
      expect(bundled.inRepo).toBe(false);
      expect(bundled.script).toBe(join(getTemplatesDir(), 'sdd', 'scripts', 'sdd-mcp-setup.mjs'));
      expect(bundled.cwd).toBe(outside);
    });
  });

  describe('fuera de un repo', () => {
    it('status solo habla de la máquina: sin decisión ni instalación', () => {
      const { status, doc } = machineStatus();
      expect(status).toBe(0);
      expect(doc.machine).toMatchObject({ decision: null, installed: false, responds: null });
      expect(doc.enabled).toBeUndefined();
      expect(doc.registered).toBeUndefined();
      expect(doc.projects).toBe(0);
    });

    it('install copia el servidor del kit publicado con la versión de la CLI, registra y no anota proyectos', async () => {
      mkdirSync(join(userHome, '.gemini'), { recursive: true });
      await mcpInstallCommand.run!({ args: { cwd: outside, _: [] } } as never);
      expect(process.exitCode).toBeUndefined();
      expect(JSON.parse(readFileSync(join(machineDir, 'mcp', 'server', 'server.json'), 'utf8'))).toEqual({ kit_version: version });
      expect(readMcpDecision()).toBe('accepted');
      expect(existsSync(join(machineDir, 'projects.json'))).toBe(false);
      expect(JSON.parse(readFileSync(join(userHome, '.gemini', 'settings.json'), 'utf8')).mcpServers.sdd.args).toEqual([entry()]);
      expect(readFileSync(claudeState, 'utf8')).toContain(entry());

      const { status, doc } = machineStatus();
      expect(status).toBe(0);
      expect(doc.machine).toMatchObject({ decision: 'accepted', installed: true, responds: true, server_version: version });
      expect(doc.user.find((item: Json) => item.harness === 'claude').state).toBe('registered');
      await mcpStatusCommand.run!({ args: { cwd: outside, json: false, _: [] } } as never);
      expect(process.exitCode).toBeUndefined();
    });

    it('uninstall deja la máquina como antes, con la decisión declined', async () => {
      await mcpInstallCommand.run!({ args: { cwd: outside, _: [] } } as never);
      await mcpUninstallCommand.run!({ args: { cwd: outside, _: [] } } as never);
      expect(existsSync(join(machineDir, 'mcp'))).toBe(false);
      expect(existsSync(claudeState)).toBe(false);
      expect(readMcpDecision()).toBe('declined');
    });
  });

  describe('pregunta única', () => {
    it('sin TTY o con -y no pregunta y no toca nada', async () => {
      expect(await offerMcpInstall({ cwd: outside, interactive: false })).toBe('skipped');
      expect(prompts.confirm).not.toHaveBeenCalled();
      expect(existsSync(machineDir)).toBe(false);
    });

    it('si acepta instala y guarda accepted; no se vuelve a preguntar', async () => {
      prompts.confirm.mockResolvedValue(true);
      expect(await offerMcpInstall({ cwd: outside, interactive: true })).toBe('installed');
      expect(prompts.confirm).toHaveBeenCalledTimes(1);
      expect(prompts.confirm.mock.calls[0]![0].message).toContain('MCP sdd');
      expect(readMcpDecision()).toBe('accepted');
      expect(existsSync(entry())).toBe(true);

      expect(await offerMcpInstall({ cwd: outside, interactive: true })).toBe('skipped');
      expect(prompts.confirm).toHaveBeenCalledTimes(1);
    });

    it('si rechaza guarda declined sin instalar y tampoco se repite', async () => {
      prompts.confirm.mockResolvedValue(false);
      expect(await offerMcpInstall({ cwd: outside, interactive: true })).toBe('declined');
      expect(readMcpDecision()).toBe('declined');
      expect(existsSync(join(machineDir, 'mcp'))).toBe(false);
      expect(await offerMcpInstall({ cwd: outside, interactive: true })).toBe('skipped');
      expect(prompts.confirm).toHaveBeenCalledTimes(1);
    });

    it('si cancela con Ctrl+C no guarda nada y la próxima vez vuelve a preguntar', async () => {
      prompts.confirm.mockResolvedValue(Symbol('cancel'));
      expect(await offerMcpInstall({ cwd: outside, interactive: true })).toBe('skipped');
      expect(readMcpDecision()).toBeNull();
      expect(existsSync(machineDir)).toBe(false);
      await offerMcpInstall({ cwd: outside, interactive: true });
      expect(prompts.confirm).toHaveBeenCalledTimes(2);
    });

    it('con una decisión previa de otro proyecto no pregunta', async () => {
      mkdirSync(machineDir, { recursive: true });
      writeFileSync(join(machineDir, 'config.json'), JSON.stringify({ user_registration: 'declined' }));
      expect(await offerMcpInstall({ cwd: outside, interactive: true })).toBe('skipped');
      expect(prompts.confirm).not.toHaveBeenCalled();
    });
  });

  describe('harness update sdd', () => {
    const stdinTty = (value: boolean | undefined) => Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
    const runUpdate = async (yes: boolean) => {
      const repo = join(root, 'update-repo');
      mkdirSync(join(repo, 'sdd'), { recursive: true });
      writeFileSync(join(repo, 'sdd', 'global.json'), '{}');
      writeFileSync(join(repo, 'sdd', 'kit.json'), JSON.stringify({ kit_version: '0.1.0', installed_at: 'x', files: {} }));
      updateSDD.mockResolvedValue({ updated: [], added: [], removedStale: [], keptCustom: [], conflicts: [], absorbedInHarness: [], migrations: [], validateOk: true });
      vi.spyOn(process, 'cwd').mockReturnValue(repo);
      await updateSddCommand.run!({ args: { yes, 'split-project': false, _: [] } } as never);
    };

    afterEach(() => stdinTty(undefined));

    it('pregunta una vez cuando hay TTY, no hay -y y la decisión es null', async () => {
      stdinTty(true);
      prompts.confirm.mockResolvedValue(false);
      await runUpdate(false);
      expect(prompts.confirm).toHaveBeenCalledTimes(1);
      expect(readMcpDecision()).toBe('declined');
      await runUpdate(false);
      expect(prompts.confirm).toHaveBeenCalledTimes(1);
    });

    it('con -y o sin TTY no pregunta', async () => {
      stdinTty(true);
      await runUpdate(true);
      stdinTty(false);
      await runUpdate(false);
      expect(prompts.confirm).not.toHaveBeenCalled();
      expect(readMcpDecision()).toBeNull();
    });
  });
});
