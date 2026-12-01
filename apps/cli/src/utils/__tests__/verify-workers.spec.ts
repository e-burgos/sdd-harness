import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Lib = {
  parseMaxWorkers(raw: unknown): number | null;
  defaultMaxWorkers(cpuCount: number): number;
  resolveMaxWorkers(input: { flag?: unknown; env?: unknown; configured?: unknown; cpuCount: number }): { value: number; source: string; note?: string };
  acceptsAppendedWorkers(script: unknown): boolean;
  canReuse(previous: object, input: { app: string; changedSincePrevious: string[]; dirtyNow: string[]; prefix: string; commands: string[] }): boolean;
  inferEntry(input: object): { quick?: string[]; full?: string[] } | null;
  applyMaxWorkers(command: string, workers: number): { command: string; limited: boolean };
  limitCommands(commands: string[], workers: number): { commands: string[]; unlimited: string[] };
  workersAdvice(unlimited: string[]): string;
  workersEnv(workers: number, env?: Record<string, string | undefined>): Record<string, string>;
  buildResult(input: Record<string, unknown>): Record<string, unknown>;
};

let lib: Lib;

beforeAll(async () => {
  const path = resolve(__dirname, '../../../templates/sdd/scripts/lib/verify.mjs');
  lib = (await import(pathToFileURL(join(path)).href)) as Lib;
});

describe('verify.mjs max workers', () => {
  it('accepts only integers of at least 1', () => {
    expect(lib.parseMaxWorkers('3')).toBe(3);
    expect(lib.parseMaxWorkers(2)).toBe(2);
    for (const bad of ['0', '-1', '1.5', 'abc', undefined, null, '', true, '0x2', '1e1', '2.0']) expect(lib.parseMaxWorkers(bad)).toBeNull();
  });

  it('defaults to half of the CPUs and never below 1', () => {
    expect(lib.defaultMaxWorkers(10)).toBe(5);
    expect(lib.defaultMaxWorkers(1)).toBe(1);
    expect(lib.defaultMaxWorkers(3)).toBe(1);
  });

  it('resolves flag, then global.json, then the default', () => {
    expect(lib.resolveMaxWorkers({ flag: '4', configured: 2, cpuCount: 16 })).toEqual({ value: 4, source: 'flag' });
    expect(lib.resolveMaxWorkers({ configured: 2, cpuCount: 16 })).toEqual({ value: 2, source: 'global.json' });
    expect(lib.resolveMaxWorkers({ configured: 0, cpuCount: 16 })).toEqual({ value: 8, source: 'default' });
  });

  it('replaces the placeholder everywhere', () => {
    expect(lib.applyMaxWorkers('pnpm test --pool-size={max_workers} --x={max_workers}', 3)).toEqual({
      command: 'pnpm test --pool-size=3 --x=3',
      limited: true,
    });
  });

  it('appends --maxWorkers to vitest and jest only when absent', () => {
    expect(lib.applyMaxWorkers('npx vitest run src/a.spec.ts', 2)).toEqual({ command: 'npx vitest run src/a.spec.ts --maxWorkers=2', limited: true });
    expect(lib.applyMaxWorkers('jest --ci', 2).command).toBe('jest --ci --maxWorkers=2');
    expect(lib.applyMaxWorkers('vitest run --maxWorkers=1', 4)).toEqual({ command: 'vitest run --maxWorkers=1', limited: true });
    expect(lib.applyMaxWorkers('jest --max-workers 1', 4)).toEqual({ command: 'jest --max-workers 1', limited: true });
  });

  it('appends --parallel to nx run-many and nx affected only when absent', () => {
    expect(lib.applyMaxWorkers('pnpm nx run-many -t lint test', 2).command).toBe('pnpm nx run-many -t lint test --parallel=2');
    expect(lib.applyMaxWorkers('nx affected -t test', 2).command).toBe('nx affected -t test --parallel=2');
    expect(lib.applyMaxWorkers('nx run-many -t test --parallel=1', 4)).toEqual({ command: 'nx run-many -t test --parallel=1', limited: true });
  });

  it('limits the right segment of a chained command', () => {
    expect(lib.applyMaxWorkers('vitest run && pnpm build', 2).command).toBe('vitest run --maxWorkers=2 && pnpm build');
    expect(lib.applyMaxWorkers('pnpm lint; jest', 2).command).toBe('pnpm lint; jest --maxWorkers=2');
  });

  it('leaves other commands untouched and reports them', () => {
    const applied = lib.applyMaxWorkers('pnpm --filter x run test', 2);
    expect(applied).toEqual({ command: 'pnpm --filter x run test', limited: false });
    const batch = lib.limitCommands(['pnpm --filter x run test', 'vitest run', 'cargo test'], 2);
    expect(batch.commands).toEqual(['pnpm --filter x run test', 'vitest run --maxWorkers=2', 'cargo test']);
    expect(batch.unlimited).toEqual(['pnpm --filter x run test', 'cargo test']);
    expect(lib.workersAdvice(batch.unlimited)).toContain('add {max_workers} (e.g. --maxWorkers={max_workers})');
  });

  it('does not mistake words that merely contain a runner name', () => {
    expect(lib.applyMaxWorkers('pnpm run vitest-report', 2).limited).toBe(false);
    expect(lib.applyMaxWorkers('pnpm run jester', 2).limited).toBe(false);
  });

  it('exposes the cap in the child environment and in the result', () => {
    expect(lib.workersEnv(3)).toEqual({ SDD_MAX_WORKERS: '3', NX_PARALLEL: '3' });
    expect(lib.buildResult({ app: 'a', level: 'quick', commands: [], maxWorkers: 3 })['max_workers']).toBe(3);
    expect('max_workers' in lib.buildResult({ app: 'a', level: 'quick', commands: [] })).toBe(false);
  });
  it('reads SDD_MAX_WORKERS between the flag and global.json and ignores an invalid one with a note', () => {
    expect(lib.resolveMaxWorkers({ flag: '4', env: '2', configured: 3, cpuCount: 16 })).toEqual({ value: 4, source: 'flag' });
    expect(lib.resolveMaxWorkers({ env: '2', configured: 3, cpuCount: 16 })).toEqual({ value: 2, source: 'SDD_MAX_WORKERS' });
    expect(lib.resolveMaxWorkers({ env: '', configured: 3, cpuCount: 16 })).toEqual({ value: 3, source: 'global.json' });
    const invalid = lib.resolveMaxWorkers({ env: 'lots', configured: 3, cpuCount: 16 });
    expect(invalid).toMatchObject({ value: 3, source: 'global.json' });
    expect(invalid.note).toContain('SDD_MAX_WORKERS="lots" ignored');
    expect(lib.resolveMaxWorkers({ env: '0', cpuCount: 4 })).toMatchObject({ value: 2, source: 'default' });
  });

  it('counts jest --runInBand, -i and -w as already limited', () => {
    for (const command of ['jest --runInBand', 'jest -i', 'pnpm exec jest -w 2', 'jest -w=2 --ci']) {
      expect(lib.applyMaxWorkers(command, 4)).toEqual({ command, limited: true });
    }
    expect(lib.applyMaxWorkers('vitest run -i', 4).command).toBe('vitest run -i --maxWorkers=4');
  });

  it.each([
    '(cd apps/api && vitest run)',
    'vitest run | tee out.log',
    'echo $(vitest --version)',
    'echo `jest --version`',
    "sh -c 'vitest run'",
    'sh -c "jest --ci"',
    'pnpm lint && vitest run | tee out.log',
    "vitest run 'unterminated",
  ])('never injects into %s and reports it as not limited', (command) => {
    expect(lib.applyMaxWorkers(command, 4)).toEqual({ command, limited: false });
    expect(lib.limitCommands([command], 4).unlimited).toEqual([command]);
  });

  it('ignores separators, pipes and parentheses inside quotes', () => {
    expect(lib.applyMaxWorkers('vitest run -t "a | b (c)"', 2).command).toBe('vitest run -t "a | b (c)" --maxWorkers=2');
    expect(lib.applyMaxWorkers('echo "a && b" && jest', 2).command).toBe('echo "a && b" && jest --maxWorkers=2');
  });

  it('places the flag before an end-of-options --', () => {
    expect(lib.applyMaxWorkers('vitest run -- src/a.spec.ts', 4).command).toBe('vitest run --maxWorkers=4 -- src/a.spec.ts');
    expect(lib.applyMaxWorkers('nx run-many -t test -- --coverage', 4).command).toBe('nx run-many -t test --parallel=4 -- --coverage');
    expect(lib.applyMaxWorkers('pnpm exec -- vitest run', 4).command).toBe('pnpm exec -- vitest run --maxWorkers=4');
  });

  it('never raises a cap the user already set in the environment', () => {
    expect(lib.workersEnv(4, { NX_PARALLEL: '1' })).toEqual({ SDD_MAX_WORKERS: '4', NX_PARALLEL: '1' });
    expect(lib.workersEnv(2, { SDD_MAX_WORKERS: '8', NX_PARALLEL: '3' })).toEqual({ SDD_MAX_WORKERS: '2', NX_PARALLEL: '2' });
    expect(lib.workersEnv(2, { NX_PARALLEL: 'yes' })).toEqual({ SDD_MAX_WORKERS: '2', NX_PARALLEL: '2' });
  });

  it('seeds run test with the placeholder only when the script plainly runs vitest or jest', () => {
    for (const script of ['vitest run', 'vitest', 'jest --ci', 'npx vitest run --coverage']) expect(lib.acceptsAppendedWorkers(script)).toBe(true);
    for (const script of ['vitest run && echo ok', 'vitest run -- a', 'jest -i', 'vitest | tee x', 'node test.js', 'mocha', undefined]) {
      expect(lib.acceptsAppendedWorkers(script)).toBe(false);
    }
    const entry = (test: string) =>
      lib.inferEntry({ id: 'apps/cli', name: 'cli', nx: false, hasDir: true, packageJson: { name: '@s/cli', scripts: { test, build: 'tsc' } } });
    expect(entry('vitest run')).toEqual({
      quick: ['pnpm --filter @s/cli run test --maxWorkers={max_workers}'],
      full: ['pnpm --filter @s/cli run test --maxWorkers={max_workers}', 'pnpm --filter @s/cli run build'],
    });
    expect(entry('node --test')?.quick).toEqual(['pnpm --filter @s/cli run test']);
  });

  it('reuses a result across machines by comparing the declared commands', () => {
    const base = { app: 'apps/api', changedSincePrevious: [], dirtyNow: [], prefix: 'sdd/' };
    const stored = (command: string, extra: object = {}) => ({ app: 'apps/api', level: 'full', ok: true, commit: 'c', dirty: [], commands: [{ command, ...extra }] });
    expect(lib.canReuse(stored('vitest run --maxWorkers=8', { declared: 'vitest run' }), { ...base, commands: ['vitest run'] })).toBe(true);
    expect(lib.canReuse({ ...stored('vitest run --maxWorkers=8'), max_workers: 8 }, { ...base, commands: ['vitest run'] })).toBe(true);
    expect(lib.canReuse(stored('vitest run'), { ...base, commands: ['vitest run'] })).toBe(true);
    expect(lib.canReuse({ ...stored('vitest run --maxWorkers=8'), max_workers: 8 }, { ...base, commands: ['vitest run --bail'] })).toBe(false);
  });
});
