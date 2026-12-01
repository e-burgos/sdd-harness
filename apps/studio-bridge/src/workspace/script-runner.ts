import { execFile } from 'node:child_process';
import path from 'node:path';

export const SCRIPT_TIMEOUT_MS = 60_000;
const SCRIPT_MAX_BUFFER = 2 * 1024 * 1024;
const USAGE_EXIT = 2;
const MESSAGE_MAX = 512;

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

export function createScriptRunner(root: string, timeoutMs: number = SCRIPT_TIMEOUT_MS): ScriptRunner {
  return (script, args) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [path.join(root, 'sdd', 'scripts', `${script}.mjs`), ...args],
        { cwd: root, timeout: timeoutMs, maxBuffer: SCRIPT_MAX_BUFFER, encoding: 'utf8', windowsHide: true },
        (error, stdout, stderr) => {
          const exit = (error as { code?: unknown } | null)?.code;
          const code = !error ? 0 : typeof exit === 'number' ? exit : -1;
          resolve({ code, stdout: typeof stdout === 'string' ? stdout : '', stderr: typeof stderr === 'string' ? stderr : '' });
        },
      );
    });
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
