import * as p from '@clack/prompts';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { version } from '../version.js';
import { getTemplatesDir } from './fs.js';

export type McpDecision = 'accepted' | 'declined' | null;

const SETUP_SCRIPT = ['sdd', 'scripts', 'sdd-mcp-setup.mjs'];

export const MCP_QUESTION =
  '¿Instalar el MCP sdd en esta máquina para usar el kit desde cualquier agente? (copia el servidor a ~/.sdd-harness y lo registra en los arneses que tengas; se pregunta una sola vez)';

export function machineHome(env: NodeJS.ProcessEnv = process.env): string {
  const harnessHome = env['SDD_HARNESS_HOME'];
  if (harnessHome) return resolve(harnessHome);
  const userHome = env['SDD_USER_HOME'];
  const home = userHome ? resolve(userHome) : homedir();
  return join(home, '.sdd-harness');
}

export function readMcpDecision(env: NodeJS.ProcessEnv = process.env): McpDecision {
  try {
    const doc = JSON.parse(readFileSync(join(machineHome(env), 'config.json'), 'utf8').replace(/^﻿/, ''));
    return doc?.user_registration === 'accepted' || doc?.user_registration === 'declined' ? doc.user_registration : null;
  } catch {
    return null;
  }
}

export interface SetupTarget {
  script: string;
  cwd: string;
  inRepo: boolean;
}

export function findSetupScript(cwd: string): SetupTarget {
  let current = resolve(cwd);
  for (;;) {
    const script = join(current, ...SETUP_SCRIPT);
    if (existsSync(script)) return { script, cwd: current, inRepo: true };
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { script: join(getTemplatesDir(), ...SETUP_SCRIPT), cwd: resolve(cwd), inRepo: false };
}

export interface SetupRun {
  status: number;
  stdout: string;
}

export function runMcpSetup(target: SetupTarget, args: string[], options: { capture?: boolean } = {}): SetupRun {
  const extra = target.inRepo ? [] : ['--kit-version', version];
  const run = spawnSync(process.execPath, [target.script, ...args, ...extra], {
    cwd: target.cwd,
    stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  });
  return { status: run.status ?? 1, stdout: options.capture ? String(run.stdout ?? '') : '' };
}

export interface OfferOptions {
  cwd: string;
  interactive: boolean;
}

export async function offerMcpInstall({ cwd, interactive }: OfferOptions): Promise<'installed' | 'declined' | 'skipped'> {
  if (!interactive || readMcpDecision() !== null) return 'skipped';
  const answer = await p.confirm({ message: MCP_QUESTION, initialValue: true });
  if (p.isCancel(answer)) return 'skipped';
  const target = findSetupScript(cwd);
  if (answer) {
    runMcpSetup(target, ['--install']);
    return 'installed';
  }
  runMcpSetup(target, ['--decision', 'declined']);
  return 'declined';
}
