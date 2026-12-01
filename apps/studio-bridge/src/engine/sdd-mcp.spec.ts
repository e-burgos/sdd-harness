import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isSddMcpActive, isSddMcpAnnounced, SDD_KIT_LINE, sddMcpServer } from './sdd-mcp';

const kitCore = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../cli/templates/sdd/dual-harness/CLAUDE.md');

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-mcp-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const installScript = () => {
  fs.mkdirSync(path.join(root, 'sdd', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sdd', 'scripts', 'sdd-mcp.mjs'), '');
};

describe('sddMcpServer', () => {
  it('points a stdio server at the repo script with the project dir', () => {
    installScript();
    expect(sddMcpServer(root, { sddMcpEnabled: true })).toEqual({
      type: 'stdio',
      command: process.execPath,
      args: [path.join(root, 'sdd', 'scripts', 'sdd-mcp.mjs')],
      env: { CLAUDE_PROJECT_DIR: root },
    });
  });

  it('is on when the snapshot says nothing about the switch', () => {
    installScript();
    expect(sddMcpServer(root, undefined)).not.toBeNull();
    expect(isSddMcpActive(root, {})).toBe(true);
  });

  it('is null when the script is missing or the switch is off', () => {
    expect(sddMcpServer(root, { sddMcpEnabled: true })).toBeNull();
    installScript();
    expect(sddMcpServer(root, { sddMcpEnabled: false })).toBeNull();
  });
});

describe('isSddMcpAnnounced', () => {
  it('does not announce the MCP when the sdd server is in disabledMcpServers', () => {
    installScript();
    expect(isSddMcpAnnounced(root, {}, [])).toBe(true);
    expect(isSddMcpAnnounced(root, {}, ['other'])).toBe(true);
    expect(isSddMcpAnnounced(root, {}, ['sdd'])).toBe(false);
    expect(isSddMcpAnnounced(root, { sddMcpEnabled: false }, [])).toBe(false);
  });
});

describe('SDD_KIT_LINE', () => {
  it('is the same text as the kit rule zero of the core', () => {
    expect(fs.readFileSync(kitCore, 'utf8').replace(/\s+/g, ' ')).toContain(SDD_KIT_LINE);
  });
});
