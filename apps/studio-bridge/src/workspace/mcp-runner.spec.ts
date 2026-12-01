import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KitMcpStatus } from '@sdd-studio/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcpRunner, toKitMcpStatus } from './mcp-runner';
import { createScriptRunner, ScriptError, type ScriptRun, type ScriptRunner } from './script-runner';

const kitSdd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../sdd');

const rawStatus = {
  enabled: true,
  registered: { '.mcp.json': 'registered', '.vscode/mcp.json': 'registered' },
  server: { ok: true, protocolVersion: '2025-06-18', name: 'sdd', version: '0.25.1', tools: 23 },
  machine: { decision: null, server_version: null, installed: false, responds: null },
  user: [{ harness: 'claude', state: 'missing' }],
  projects: 0,
};

const reply = (code: number, stdout = '', stderr = ''): ScriptRun => ({ code, stdout, stderr });

const recording = (responses: ScriptRun[]) => {
  const calls: { script: string; args: string[] }[] = [];
  const run: ScriptRunner = async (script, args) => {
    calls.push({ script, args });
    return responses[Math.min(calls.length - 1, responses.length - 1)]!;
  };
  return { calls, run };
};

describe('toKitMcpStatus', () => {
  it('maps the setup status to the protocol shape', () => {
    const status = toKitMcpStatus(rawStatus);
    expect(KitMcpStatus.parse(status)).toEqual(status);
    expect(status.project).toEqual([
      { file: '.mcp.json', state: 'registered' },
      { file: '.vscode/mcp.json', state: 'registered' },
    ]);
    expect(status.server).toEqual({ ok: true, version: '0.25.1', tools: 23 });
    expect(status.machine).toEqual({ decision: null, installed: false, responds: null });
  });

  it('keeps an accepted decision with the installed server version', () => {
    const status = toKitMcpStatus({ ...rawStatus, machine: { decision: 'accepted', server_version: '0.25.1', installed: true, responds: true } });
    expect(status.machine).toEqual({ decision: 'accepted', version: '0.25.1', installed: true, responds: true });
  });

  it('rejects an unreadable body', () => {
    expect(() => toKitMcpStatus({})).toThrow(ScriptError);
  });
});

describe('createMcpRunner', () => {
  const ok = reply(0, JSON.stringify(rawStatus));

  it('reads the status, also when the server does not answer (exit 1)', async () => {
    const { calls, run } = recording([reply(1, JSON.stringify({ ...rawStatus, server: { ok: false } }))]);
    const status = await createMcpRunner('/r', run).status();
    expect(status.server.ok).toBe(false);
    expect(calls).toEqual([{ script: 'sdd-mcp-setup', args: ['--status', '--json'] }]);
  });

  it.each([
    ['enable', (r: ReturnType<typeof createMcpRunner>) => r.enable(true), ['--enable', '--quiet']],
    ['disable', (r: ReturnType<typeof createMcpRunner>) => r.enable(false), ['--disable', '--quiet']],
    ['project', (r: ReturnType<typeof createMcpRunner>) => r.registerProject(), ['--project', '--quiet']],
    ['repair', (r: ReturnType<typeof createMcpRunner>) => r.repair(), ['--project', '--repair', '--quiet']],
    ['install', (r: ReturnType<typeof createMcpRunner>) => r.install(), ['--install', '--quiet']],
    ['decline', (r: ReturnType<typeof createMcpRunner>) => r.decline(), ['--decision', 'declined', '--quiet']],
  ])('%s runs its flags then reads the status', async (_name, act, args) => {
    const { calls, run } = recording([reply(0), ok]);
    await act(createMcpRunner('/r', run));
    expect(calls.map((call) => call.args)).toEqual([args, ['--status', '--json']]);
  });

  it('turns a usage error into bad-request and a failure into internal', async () => {
    await expect(createMcpRunner('/r', recording([reply(2, '', '[sdd] bad flag')]).run).install()).rejects.toMatchObject({ code: 'bad-request' });
    await expect(createMcpRunner('/r', recording([reply(3, '', 'boom')]).run).install()).rejects.toMatchObject({ code: 'internal' });
  });
});

const FAKE_CLAUDE = '#!/bin/sh\necho "$@" >> "$FAKE_CLAUDE_LOG"\nif [ "$1" = "--version" ]; then exit 0; fi\necho "No MCP server found with name: sdd" >&2\nexit 1\n';
const FAKE_CLAUDE_CMD = '@echo off\r\necho %* >> "%FAKE_CLAUDE_LOG%"\r\nif "%1"=="--version" exit /b 0\r\nexit /b 1\r\n';

describe('against the real kit', () => {
  let root: string;
  let home: string;
  const previous = {
    harness: process.env.SDD_HARNESS_HOME,
    user: process.env.SDD_USER_HOME,
    path: process.env.PATH,
    log: process.env.FAKE_CLAUDE_LOG,
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'mcp-runner-'));
    home = await mkdtemp(path.join(os.tmpdir(), 'mcp-home-'));
    const bin = path.join(home, 'bin');
    await mkdir(bin, { recursive: true });
    await writeFile(path.join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
    await writeFile(path.join(bin, 'claude.cmd'), FAKE_CLAUDE_CMD);
    process.env.PATH = `${bin}${path.delimiter}${previous.path ?? ''}`;
    process.env.FAKE_CLAUDE_LOG = path.join(home, 'claude.log');
    process.env.SDD_HARNESS_HOME = path.join(home, 'harness');
    process.env.SDD_USER_HOME = path.join(home, 'user');
    await mkdir(path.join(root, 'sdd'), { recursive: true });
    await cp(path.join(kitSdd, 'scripts'), path.join(root, 'sdd', 'scripts'), { recursive: true });
    await cp(path.join(kitSdd, 'schemas'), path.join(root, 'sdd', 'schemas'), { recursive: true });
    await cp(path.join(kitSdd, 'commands.json'), path.join(root, 'sdd', 'commands.json'));
    await writeFile(path.join(root, 'sdd', 'global.json'), JSON.stringify({ project: 'p', profile: 'team' }));
    await writeFile(path.join(root, 'sdd', 'tools.json'), JSON.stringify({ rtk: { enabled: false } }));
  });

  afterEach(async () => {
    const restored = [
      ['SDD_HARNESS_HOME', previous.harness],
      ['SDD_USER_HOME', previous.user],
      ['PATH', previous.path],
      ['FAKE_CLAUDE_LOG', previous.log],
    ] as const;
    for (const [key, value] of restored) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });

  it('registers the project and reports an undecided machine without touching the home', async () => {
    const runner = createMcpRunner(root, createScriptRunner(root));
    const status = await runner.registerProject();
    expect(status.enabled).toBe(true);
    expect(status.project.some((row) => row.file === '.mcp.json' && row.state === 'registered')).toBe(true);
    expect(status.machine).toMatchObject({ decision: null, installed: false });
    expect(await readFile(path.join(home, 'claude.log'), 'utf8')).toContain('mcp get sdd');
  });

  it('switches off and records the declined decision in the temporary home', async () => {
    const runner = createMcpRunner(root, createScriptRunner(root));
    expect((await runner.enable(false)).enabled).toBe(false);
    expect((await runner.decline()).machine.decision).toBe('declined');
  });
});
