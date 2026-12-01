import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const SCRIPT_TIMEOUT_MS = 60_000;
const SCRIPT_MAX_BUFFER = 2 * 1024 * 1024;
const USAGE_EXIT = 2;
const MESSAGE_MAX = 512;
const MS_PER_SECOND = 1000;

export interface ScriptRun {
  code: number;
  stdout: string;
  stderr: string;
}

export type ScriptRunner = (script: string, args: string[]) => Promise<ScriptRun>;

export class ScriptError extends Error {
  constructor(
    readonly code: 'bad-request' | 'internal',
    message: string,
  ) {
    super(message);
  }
}

interface CatalogCommand {
  script?: unknown;
  prefix?: unknown;
  timeout_seconds?: unknown;
}

const prefixOf = (command: CatalogCommand): string[] =>
  Array.isArray(command.prefix) ? command.prefix.filter((token): token is string => typeof token === 'string') : [];

const startsWithPrefix = (args: string[], prefix: string[]): boolean => prefix.every((token, index) => args[index] === token);

function readCatalogCommands(root: string): CatalogCommand[] {
  try {
    const commands = (JSON.parse(readFileSync(path.join(root, 'sdd', 'commands.json'), 'utf8')) as { commands?: unknown }).commands;
    return Array.isArray(commands) ? (commands as CatalogCommand[]) : [];
  } catch {
    return [];
  }
}

export function catalogTimeoutMs(root: string, script: string, args: string[]): number | null {
  const [command] = readCatalogCommands(root)
    .filter((candidate) => candidate.script === `${script}.mjs` && startsWithPrefix(args, prefixOf(candidate)))
    .sort((a, b) => prefixOf(b).length - prefixOf(a).length);
  const seconds = command?.timeout_seconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds * MS_PER_SECOND : null;
}

export const timeoutMessage = (script: string, timeoutMs: number): string =>
  `${script} timed out after ${Math.round(timeoutMs / MS_PER_SECOND)} s and was stopped; the command may have been applied: check sdd/ before running it again`;

export function killProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function runScriptProcess(root: string, script: string, args: string[], timeoutMs: number): Promise<ScriptRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'sdd', 'scripts', `${script}.mjs`), ...args], {
      cwd: root,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const output = { stdout: '', stderr: '', overflow: false, timedOut: false };
    const collect = (key: 'stdout' | 'stderr') => (chunk: Buffer) => {
      output[key] += chunk.toString('utf8');
      if (output.stdout.length + output.stderr.length <= SCRIPT_MAX_BUFFER) return;
      output.overflow = true;
      killProcessTree(child);
    };
    child.stdout?.on('data', collect('stdout'));
    child.stderr?.on('data', collect('stderr'));
    const timer = setTimeout(() => {
      output.timedOut = true;
      killProcessTree(child);
    }, timeoutMs);
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: -1, stdout: output.stdout, stderr: output.stderr });
    });
    child.on('close', (exit) => {
      clearTimeout(timer);
      if (output.timedOut) reject(new ScriptError('internal', timeoutMessage(script, timeoutMs)));
      else resolve({ code: output.overflow || typeof exit !== 'number' ? -1 : exit, stdout: output.stdout, stderr: output.stderr });
    });
  });
}

export function createScriptRunner(root: string, timeoutMs?: number): ScriptRunner {
  return (script, args) => runScriptProcess(root, script, args, timeoutMs ?? catalogTimeoutMs(root, script, args) ?? SCRIPT_TIMEOUT_MS);
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function scriptMessage(run: ScriptRun, fallback: string): string {
  const error = (tryParse(run.stdout) as { error?: unknown } | undefined)?.error;
  if (typeof error === 'string' && error.length > 0) return error.slice(0, MESSAGE_MAX);
  const line = run.stderr.split('\n').find((candidate) => candidate.trim().length > 0);
  const message = line?.replace(/^\[sdd[^\]]*\]\s*✗?\s*/, '').trim();
  return message ? message.slice(0, MESSAGE_MAX) : fallback;
}

export function parseScriptJson(run: ScriptRun, script: string): unknown {
  const parsed = tryParse(run.stdout);
  if (parsed === undefined) throw new ScriptError('internal', `${script} returned an unreadable result`);
  return parsed;
}

export async function runJsonScript(run: ScriptRunner, script: string, args: string[], acceptedCodes: number[] = [0]): Promise<unknown> {
  const result = await run(script, [...args, '--json']);
  if (result.code === USAGE_EXIT) throw new ScriptError('bad-request', scriptMessage(result, `${script} rejected the arguments`));
  if (!acceptedCodes.includes(result.code)) throw new ScriptError('internal', `${script} failed (${result.code})`);
  return parseScriptJson(result, script);
}
