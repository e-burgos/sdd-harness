import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createParallelRunner } from './parallel-runner';
import type { ScriptRunner } from './script-runner';

interface CatalogArg {
  name: string;
  kind: 'positional' | 'flag' | 'switch';
  flag?: string;
}

interface CatalogCommand {
  name: string;
  script: string;
  prefix?: string[];
  args: CatalogArg[];
}

const catalogFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../cli/templates/sdd/commands.json');
const catalog = (JSON.parse(readFileSync(catalogFile, 'utf8')) as { commands: CatalogCommand[] }).commands;

const IMPLICIT_FLAGS = new Set(['--json']);

const startsWith = (args: string[], prefix: string[]): boolean => prefix.every((token, index) => args[index] === token);

const commandFor = (script: string, args: string[]): CatalogCommand | undefined =>
  catalog
    .filter((command) => command.script === `${script}.mjs` && startsWith(args, command.prefix ?? []))
    .sort((a, b) => (b.prefix?.length ?? 0) - (a.prefix?.length ?? 0))[0];

function undeclaredIn(command: CatalogCommand, args: string[]): string[] {
  const flags = new Map<string, CatalogArg['kind']>(command.args.filter((arg) => arg.kind !== 'positional').map((arg) => [`--${arg.flag ?? arg.name}`, arg.kind] as const));
  const positionals = command.args.filter((arg) => arg.kind === 'positional').length;
  const rest = args.slice(command.prefix?.length ?? 0);
  const problems: string[] = [];
  let positional = 0;
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (IMPLICIT_FLAGS.has(token)) continue;
    if (token === '-' || !token.startsWith('--')) {
      positional += 1;
      continue;
    }
    const inline = token.indexOf('=');
    const name = inline === -1 ? token : token.slice(0, inline);
    const kind = flags.get(name);
    if (!kind) problems.push(token);
    else if (kind === 'flag' && inline === -1) index += 1;
  }
  if (positional > positionals) problems.push(`${positional} positionals for ${positionals} declared`);
  return problems;
}

const issued = async () => {
  const calls: { script: string; args: string[] }[] = [];
  const run: ScriptRunner = async (script, args) => {
    calls.push({ script, args });
    return { code: 0, stdout: '{}', stderr: '' };
  };
  const parallel = createParallelRunner('/nowhere', run);
  const attempts = [
    () => parallel.openFix({ spec: 'spec-a-001-x', title: 'T', type: 'FIX', severity: 'low', description: 'd', author: 'dev' }),
    () => parallel.openFix({ spec: null, title: 'T', type: 'HOTFIX', severity: 'high' }),
    () => parallel.closeFix({ fix: 'FIX-a-001-001', files: ['a.ts', 'b.ts'], tokens: 10, model: 'sonnet', effort: 'medium', agent: 'implementor-back', source: 'studio', approx: true, test: 't' }),
    () => parallel.closeFix({ fix: 'FIX-a-001-001', files: ['a.ts'], tokensIn: 5, tokensOut: 6, model: 'opus', effort: 'high', agent: 'implementor-back' }),
    () => parallel.listReservations(),
    () => parallel.reserve({ spec: 'spec-a-001-x', app: 'apps/web', ep: 2, comp: 3, migration: true }),
    () => parallel.release({ spec: 'spec-a-001-x', app: 'apps/web' }),
    () => parallel.pruneReservations(),
    () => parallel.mergeDriversStatus(),
    () => parallel.installMergeDrivers(),
    () => parallel.format(false),
    () => parallel.format(true),
  ];
  for (const attempt of attempts) await attempt().catch(() => undefined);
  return calls;
};

describe('parallel runner against the kit command catalog', () => {
  it('only runs scripts the catalog declares', async () => {
    for (const { script, args } of await issued()) expect(commandFor(script, args), `${script} ${args.join(' ')}`).toBeDefined();
  });

  it('only builds flags and positionals the catalog declares for that script', async () => {
    for (const { script, args } of await issued()) {
      const command = commandFor(script, args)!;
      expect(undeclaredIn(command, args), `${command.name}: ${script} ${args.join(' ')}`).toEqual([]);
    }
  });

  it('covers fix, reservations, merge drivers and format', async () => {
    const scripts = new Set((await issued()).map((call) => call.script));
    expect([...scripts].sort()).toEqual(['sdd-fix', 'sdd-format', 'sdd-merge', 'sdd-reserve']);
  });

  it('detects an undeclared flag', () => {
    const command = catalog.find((entry) => entry.name === 'reserve_prune')!;
    expect(undeclaredIn(command, ['prune', '--force'])).toEqual(['--force']);
  });
});
