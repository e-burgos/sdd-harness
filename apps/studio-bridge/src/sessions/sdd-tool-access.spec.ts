import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindsSession, createSddCatalogReader, parseSddCatalog, projectPointsOutside, sddToolAccess } from './sdd-tool-access';

const kitCatalog = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../cli/templates/sdd/commands.json');

const catalog = parseSddCatalog(fs.readFileSync(kitCatalog, 'utf8'));

describe('sddToolAccess', () => {
  it.each(['projects', 'status', 'context', 'use', 'gate', 'validate', 'reserve_list', 'merge_drivers_status', 'format_check'])(
    'allows %s without asking',
    (name) => expect(sddToolAccess(`mcp__sdd__sdd_${name}`, catalog)).toBe('read'),
  );

  it.each(['task_start', 'task_done', 'fix_open', 'fix_close', 'reserve', 'verify', 'format', 'pack', 'release', 'rebuild_catalog'])(
    'treats %s as a write',
    (name) => expect(sddToolAccess(`mcp__sdd__sdd_${name}`, catalog)).toBe('write'),
  );

  it('treats a tool missing from the catalog as a write', () => {
    expect(sddToolAccess('mcp__sdd__sdd_future_tool', catalog)).toBe('write');
    expect(sddToolAccess('mcp__sdd__sdd_use', new Map())).toBe('write');
  });

  it('reads the fixed tools without a catalog', () => {
    expect(sddToolAccess('mcp__sdd__sdd_status', new Map())).toBe('read');
  });

  it('treats any tool as a write when its project points outside the workspace', () => {
    expect(sddToolAccess('mcp__sdd__sdd_status', catalog, true)).toBe('write');
    expect(sddToolAccess('mcp__sdd__sdd_validate', catalog, true)).toBe('write');
    expect(sddToolAccess('mcp__other__sdd_status', catalog, true)).toBe('other');
  });

  it('ignores tools that are not sdd kit tools', () => {
    for (const name of ['Bash', 'mcp__other__sdd_status', 'mcp__sdd__other', 'mcp__sdd__resource']) expect(sddToolAccess(name, catalog)).toBe('other');
  });
});

describe('bindsSession', () => {
  it('binds only from the catalog commands with binds: true', () => {
    for (const name of ['use', 'gate', 'fix_open']) expect(bindsSession(`mcp__sdd__sdd_${name}`, catalog)).toBe(true);
    for (const name of ['context', 'status', 'projects', 'fix_close', 'validate', 'future']) expect(bindsSession(`mcp__sdd__sdd_${name}`, catalog)).toBe(false);
    expect(bindsSession('mcp__other__sdd_use', catalog)).toBe(false);
  });

  it('falls back to use, gate and fix_open without a catalog', () => {
    expect(bindsSession('mcp__sdd__sdd_gate', new Map())).toBe(true);
    expect(bindsSession('mcp__sdd__sdd_context', new Map())).toBe(false);
  });
});

describe('projectPointsOutside', () => {
  let workspace: string;
  let worktree: string;
  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-scope-'));
    worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-scope-wt-'));
  });
  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(worktree, { recursive: true, force: true });
  });

  it('keeps the workspace, its worktrees, its own name and no project inside', () => {
    const scope = { roots: [workspace, worktree], name: 'demo' };
    for (const project of [undefined, null, '', workspace, path.join(workspace, 'apps', 'x'), worktree, 'demo']) {
      expect(projectPointsOutside(project, scope)).toBe(false);
    }
  });

  it('treats another path, another name, a parent folder or a non-string as outside', () => {
    const scope = { roots: [workspace], name: 'demo' };
    for (const project of [os.tmpdir(), path.join(workspace, '..', 'evil'), `${workspace}-evil`, 'other', 42]) {
      expect(projectPointsOutside(project, scope)).toBe(true);
    }
    expect(projectPointsOutside('demo', { roots: [workspace], name: null })).toBe(true);
  });
});

describe('createSddCatalogReader', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-catalog-'));
    fs.mkdirSync(path.join(root, 'sdd'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (writes: boolean, mtime: number) => {
    const file = path.join(root, 'sdd', 'commands.json');
    fs.writeFileSync(file, JSON.stringify({ commands: [{ name: 'use', writes }] }));
    fs.utimesSync(file, mtime, mtime);
  };

  it('reads the repo catalog and refreshes it when the file changes', async () => {
    const reader = createSddCatalogReader(root);
    write(false, 1000);
    expect((await reader.read()).get('use')).toEqual({ writes: false, binds: false });
    write(true, 2000);
    expect((await reader.read()).get('use')).toEqual({ writes: true, binds: false });
  });

  it('answers an empty catalog when the file is missing or broken', async () => {
    const reader = createSddCatalogReader(root);
    expect((await reader.read()).size).toBe(0);
    fs.writeFileSync(path.join(root, 'sdd', 'commands.json'), '{');
    expect((await reader.read()).size).toBe(0);
  });
});
