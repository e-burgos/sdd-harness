import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  KitFixResult,
  KitMergeDrivers,
  KitRegistryFormat,
  KitReservations,
  type KitFixCloseRequest,
  type KitFixOpenRequest,
  type KitReleaseRequest,
  type KitReserveRequest,
} from '@sdd-studio/protocol';
import { createScriptRunner, parseScriptJson, runJsonScript, ScriptError, scriptMessage, type ScriptRunner } from './script-runner';

const USAGE_EXIT = 2;
const VALIDATION_RED_EXIT = 1;

const unreadable = (script: string) => new ScriptError('internal', `${script} returned an unreadable result`);

const parseWith = <T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, raw: unknown, script: string): T => {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw unreadable(script);
  return parsed.data;
};

const flag = (name: string, value: string | number): string => `--${name}=${value}`;

export function fixOpenArgs(request: KitFixOpenRequest): string[] {
  const args = [request.spec ?? '-', request.title, flag('type', request.type), flag('severity', request.severity)];
  if (request.description) args.push(flag('description', request.description));
  if (request.author) args.push(flag('author', request.author));
  return args;
}

export function fixCloseArgs(request: KitFixCloseRequest): string[] {
  const args = ['close', request.fix, flag('files', request.files.join(','))];
  if (request.tokens !== undefined) args.push(flag('tokens', request.tokens));
  else args.push(flag('tokens-in', String(request.tokensIn)), flag('tokens-out', String(request.tokensOut)));
  args.push(flag('model', request.model), flag('effort', request.effort), flag('agent', request.agent));
  if (request.source) args.push(flag('source', request.source));
  if (request.approx) args.push('--approx');
  if (request.test) args.push(flag('test', request.test));
  return args;
}

const toFixResult = (raw: unknown, script: string): KitFixResult => {
  const body = raw as { ok?: unknown; fix?: { id?: unknown; fix_document?: unknown }; marker?: unknown };
  return parseWith(KitFixResult, { ok: body.ok === true, fix: body.fix?.id, document: body.fix?.fix_document, marker: body.marker }, script);
};

export async function openFix(run: ScriptRunner, request: KitFixOpenRequest): Promise<KitFixResult> {
  return toFixResult(await runJsonScript(run, 'sdd-fix', fixOpenArgs(request)), 'sdd-fix');
}

export async function closeFix(run: ScriptRunner, request: KitFixCloseRequest): Promise<KitFixResult> {
  const result = await run('sdd-fix', [...fixCloseArgs(request), '--json']);
  if (result.code === USAGE_EXIT) throw new ScriptError('bad-request', scriptMessage(result, 'sdd-fix rejected the arguments'));
  if (result.code === VALIDATION_RED_EXIT) return { ok: false, fix: request.fix, error: scriptMessage(result, 'validation is red after closing the fix') };
  if (result.code !== 0) throw new ScriptError('internal', `sdd-fix failed (${result.code})`);
  return toFixResult(parseScriptJson(result, 'sdd-fix'), 'sdd-fix');
}

async function readPolicy(root: string): Promise<'warn' | 'block'> {
  try {
    const doc = JSON.parse(await readFile(path.join(root, 'sdd', 'reservations.json'), 'utf8')) as { policy?: unknown };
    return doc.policy === 'block' ? 'block' : 'warn';
  } catch {
    return 'warn';
  }
}

export async function listReservations(root: string, run: ScriptRunner): Promise<KitReservations> {
  const raw = (await runJsonScript(run, 'sdd-reserve', ['list'])) as { reservations?: unknown };
  return parseWith(KitReservations, { policy: await readPolicy(root), reservations: raw.reservations }, 'sdd-reserve');
}

async function runReserveAction(run: ScriptRunner, args: string[]): Promise<void> {
  const result = await run('sdd-reserve', [...args, '--json']);
  if (result.code === 0) return;
  if (result.code === USAGE_EXIT || result.code === 1) throw new ScriptError('bad-request', scriptMessage(result, 'sdd-reserve rejected the request'));
  throw new ScriptError('internal', `sdd-reserve failed (${result.code})`);
}

export function reserveArgs(request: KitReserveRequest): string[] {
  const args = [request.spec];
  if (request.app) args.push(flag('app', request.app));
  if (request.ep) args.push(flag('ep', request.ep));
  if (request.comp) args.push(flag('comp', request.comp));
  if (request.migration) args.push('--migration');
  return args;
}

export const releaseArgs = (request: KitReleaseRequest): string[] => ['release', request.spec, ...(request.app ? [flag('app', request.app)] : [])];

export async function reserve(root: string, run: ScriptRunner, request: KitReserveRequest): Promise<KitReservations> {
  await runReserveAction(run, reserveArgs(request));
  return listReservations(root, run);
}

export async function release(root: string, run: ScriptRunner, request: KitReleaseRequest): Promise<KitReservations> {
  await runReserveAction(run, releaseArgs(request));
  return listReservations(root, run);
}

export async function pruneReservations(root: string, run: ScriptRunner): Promise<KitReservations> {
  await runReserveAction(run, ['prune']);
  return listReservations(root, run);
}

const byDriverKind = (record: Record<string, unknown> | undefined) => ({
  json: record?.['sdd-json'],
  constitution: record?.['sdd-constitution'],
  generated: record?.['sdd-generated'],
});

const mergeDriversOf = (raw: unknown): KitMergeDrivers => {
  const body = raw as { repository?: unknown; drivers?: Record<string, unknown>; states?: Record<string, unknown>; attributes?: unknown; node?: unknown };
  return parseWith(
    KitMergeDrivers,
    {
      repository: body.repository,
      attributes: body.attributes,
      drivers: byDriverKind(body.drivers),
      ...(body.states ? { states: byDriverKind(body.states) } : {}),
      ...(typeof body.node === 'boolean' ? { node: body.node } : {}),
    },
    'sdd-merge',
  );
};

export async function mergeDriversStatus(run: ScriptRunner): Promise<KitMergeDrivers> {
  return mergeDriversOf(await runJsonScript(run, 'sdd-merge', ['status']));
}

export async function installMergeDrivers(run: ScriptRunner): Promise<KitMergeDrivers> {
  const result = await run('sdd-merge', ['install']);
  if (result.code === USAGE_EXIT) throw new ScriptError('bad-request', scriptMessage(result, 'sdd-merge rejected the request'));
  if (result.code !== 0) throw new ScriptError('internal', `sdd-merge failed (${result.code})`);
  return mergeDriversStatus(run);
}

export async function formatRegistries(run: ScriptRunner, apply: boolean): Promise<KitRegistryFormat> {
  const raw = (await runJsonScript(run, 'sdd-format', apply ? [] : ['--check'], [0, 1])) as { out_of_format?: unknown; unparseable?: unknown };
  const unparseable = Array.isArray(raw.unparseable) ? raw.unparseable : [];
  if (unparseable.length > 0) throw new ScriptError('bad-request', `registries that do not parse: ${unparseable.join(', ')}`.slice(0, 512));
  return parseWith(KitRegistryFormat, { files: raw.out_of_format }, 'sdd-format');
}

export interface ParallelRunner {
  openFix(request: KitFixOpenRequest): Promise<KitFixResult>;
  closeFix(request: KitFixCloseRequest): Promise<KitFixResult>;
  listReservations(): Promise<KitReservations>;
  reserve(request: KitReserveRequest): Promise<KitReservations>;
  release(request: KitReleaseRequest): Promise<KitReservations>;
  pruneReservations(): Promise<KitReservations>;
  mergeDriversStatus(): Promise<KitMergeDrivers>;
  installMergeDrivers(): Promise<KitMergeDrivers>;
  format(apply: boolean): Promise<KitRegistryFormat>;
}

export function createParallelRunner(root: string, run: ScriptRunner = createScriptRunner(root)): ParallelRunner {
  return {
    openFix: (request) => openFix(run, request),
    closeFix: (request) => closeFix(run, request),
    listReservations: () => listReservations(root, run),
    reserve: (request) => reserve(root, run, request),
    release: (request) => release(root, run, request),
    pruneReservations: () => pruneReservations(root, run),
    mergeDriversStatus: () => mergeDriversStatus(run),
    installMergeDrivers: () => installMergeDrivers(run),
    format: (apply) => formatRegistries(run, apply),
  };
}
