import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Lib = {
  parseMaxWorkers(raw: unknown): number | null;
  defaultMaxWorkers(cpuCount: number): number;
  resolveMaxWorkers(input: { flag?: unknown; configured?: unknown; cpuCount: number }): { value: number; source: string };
  applyMaxWorkers(command: string, workers: number): { command: string; limited: boolean };
  limitCommands(commands: string[], workers: number): { commands: string[]; unlimited: string[] };
  workersAdvice(unlimited: string[]): string;
  workersEnv(workers: number): Record<string, string>;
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
    for (const bad of ['0', '-1', '1.5', 'abc', undefined, null, '']) expect(lib.parseMaxWorkers(bad)).toBeNull();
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
});
