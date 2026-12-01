import { describe, it, expect, beforeAll } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Unit = { kind: 'cycle'; spec: string; cycle: string } | { kind: 'fix'; fix: string };
type Binding = {
  session_id: string;
  unit: Unit;
  worktree: string;
  harness: string;
  source: string;
  bound_at: string;
  updated_at: string;
  ended_at: string | null;
};
type Registry = {
  formatBindMarker: (unit: Unit, worktree?: string | null) => string;
  parseBindMarker: (text: string) => Unit | null;
  judgeSessionEdit: (args: { gate: 'block' | 'warn'; binding: Binding | null; openUnits: Unit[]; rel: string; now: number }) => { kind: string; code?: string };
};

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const CYCLE: Unit = { kind: 'cycle', spec: 'spec-dev-001-orders', cycle: 'cycle-01' };
const FIX: Unit = { kind: 'fix', fix: 'FIX-dev-001-001' };
let registry: Registry;

beforeAll(async () => {
  registry = (await import(pathToFileURL(resolve(__dirname, '../../../templates/sdd/scripts/lib/session-registry.mjs')).href)) as Registry;
});

const bindingTo = (unit: Unit): Binding => ({
  session_id: 's',
  unit,
  worktree: '/repo',
  harness: 'claude-code',
  source: 'sdd-use',
  bound_at: new Date(NOW).toISOString(),
  updated_at: new Date(NOW).toISOString(),
  ended_at: null,
});

describe('a session bound to an open fix (sdd:fix)', () => {
  it('can edit code even when a cycle is open in parallel', () => {
    const verdict = registry.judgeSessionEdit({ gate: 'block', binding: bindingTo(FIX), openUnits: [CYCLE, FIX], rel: 'src/a.ts', now: NOW });
    expect(verdict).toEqual({ kind: 'allow' });
  });

  it('is denied once the fix is no longer open', () => {
    const verdict = registry.judgeSessionEdit({ gate: 'block', binding: bindingTo(FIX), openUnits: [CYCLE], rel: 'src/a.ts', now: NOW });
    expect(verdict).toMatchObject({ kind: 'deny', code: 'closed' });
  });

  it('the marker printed by sdd:fix parses back to the fix unit', () => {
    expect(registry.parseBindMarker(registry.formatBindMarker(FIX, '/repo'))).toEqual(FIX);
  });
});
