import { KitMcpStatus } from '@sdd-studio/protocol';
import { createScriptRunner, parseScriptJson, ScriptError, scriptMessage, type ScriptRunner } from './script-runner';

const SETUP_SCRIPT = 'sdd-mcp-setup';
const USAGE_EXIT = 2;
const SERVER_DOWN_EXIT = 1;

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const optional = <T>(value: T | null | undefined): T | undefined => (value === null ? undefined : value);

export function toKitMcpStatus(raw: unknown): KitMcpStatus {
  const body = asRecord(raw);
  const server = asRecord(body.server);
  const machine = asRecord(body.machine);
  const parsed = KitMcpStatus.safeParse({
    enabled: body.enabled,
    project: Object.entries(asRecord(body.registered)).map(([file, state]) => ({ file, state })),
    server: { ok: server.ok === true, version: optional(server.version), tools: optional(server.tools) },
    machine: {
      decision: machine.decision,
      version: optional(machine.server_version),
      installed: machine.installed === true,
      responds: machine.responds,
    },
    user: Array.isArray(body.user) ? body.user : [],
    projects: body.projects,
  });
  if (!parsed.success) throw new ScriptError('internal', `${SETUP_SCRIPT} returned an unreadable result`);
  return parsed.data;
}

export async function readMcpStatus(run: ScriptRunner): Promise<KitMcpStatus> {
  const result = await run(SETUP_SCRIPT, ['--status', '--json']);
  if (result.code === USAGE_EXIT) throw new ScriptError('bad-request', scriptMessage(result, `${SETUP_SCRIPT} rejected the arguments`));
  if (result.code !== 0 && result.code !== SERVER_DOWN_EXIT) throw new ScriptError('internal', `${SETUP_SCRIPT} failed (${result.code})`);
  return toKitMcpStatus(parseScriptJson(result, SETUP_SCRIPT));
}

async function applyThenStatus(run: ScriptRunner, args: string[]): Promise<KitMcpStatus> {
  const result = await run(SETUP_SCRIPT, args);
  if (result.code === USAGE_EXIT) throw new ScriptError('bad-request', scriptMessage(result, `${SETUP_SCRIPT} rejected the arguments`));
  if (result.code !== 0) throw new ScriptError('internal', scriptMessage(result, `${SETUP_SCRIPT} failed (${result.code})`));
  return readMcpStatus(run);
}

export interface McpRunner {
  status(): Promise<KitMcpStatus>;
  enable(enabled: boolean): Promise<KitMcpStatus>;
  registerProject(): Promise<KitMcpStatus>;
  repair(): Promise<KitMcpStatus>;
  install(): Promise<KitMcpStatus>;
  decline(): Promise<KitMcpStatus>;
}

export function createMcpRunner(root: string, run: ScriptRunner = createScriptRunner(root)): McpRunner {
  return {
    status: () => readMcpStatus(run),
    enable: (enabled) => applyThenStatus(run, [enabled ? '--enable' : '--disable', '--quiet']),
    registerProject: () => applyThenStatus(run, ['--project', '--quiet']),
    repair: () => applyThenStatus(run, ['--project', '--repair', '--quiet']),
    install: () => applyThenStatus(run, ['--install', '--quiet']),
    decline: () => applyThenStatus(run, ['--decision', 'declined', '--quiet']),
  };
}
