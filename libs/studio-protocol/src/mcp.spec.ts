import { describe, expect, it } from 'vitest';
import { BRIDGE_FEATURES, ClientCommand, KitMcpStatus } from './index';

const base = { kind: 'command', id: 'c1' } as const;

const status = {
  enabled: true,
  project: [{ file: '.mcp.json', state: 'registered' }],
  server: { ok: true, version: '0.25.1', tools: 23 },
  machine: { decision: null, installed: false, responds: null },
  user: [{ harness: 'claude', state: 'missing' }],
  projects: 0,
};

describe('kit.mcp commands', () => {
  it('parses the status and action commands', () => {
    for (const name of ['kit.mcp.status', 'kit.mcp.project', 'kit.mcp.repair', 'kit.mcp.install', 'kit.mcp.decline']) {
      expect(ClientCommand.parse({ ...base, cmd: name })).toMatchObject({ cmd: name });
    }
  });

  it('parses the switch and requires its flag', () => {
    expect(ClientCommand.parse({ ...base, cmd: 'kit.mcp.enable', enabled: false })).toMatchObject({ enabled: false });
    expect(ClientCommand.safeParse({ ...base, cmd: 'kit.mcp.enable' }).success).toBe(false);
  });

  it('announces the kit-mcp feature', () => {
    expect(BRIDGE_FEATURES).toContain('kit-mcp');
  });
});

describe('KitMcpStatus', () => {
  it('parses a status with a null machine decision', () => {
    expect(KitMcpStatus.parse(status).machine.decision).toBeNull();
  });

  it('degrades an unknown decision to null and keeps the rest', () => {
    const parsed = KitMcpStatus.parse({ ...status, machine: { ...status.machine, decision: 'maybe' } });
    expect(parsed.machine.decision).toBeNull();
    expect(parsed.server.tools).toBe(23);
  });

  it('rejects a status without the enabled flag', () => {
    expect(KitMcpStatus.safeParse({ ...status, enabled: undefined }).success).toBe(false);
  });
});
