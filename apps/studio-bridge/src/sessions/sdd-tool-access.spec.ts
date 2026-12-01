import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSddCatalogReader, parseSddCatalog, sddToolAccess } from './sdd-tool-access';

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

  it('ignores tools that are not sdd kit tools', () => {
    for (const name of ['Bash', 'mcp__other__sdd_status', 'mcp__sdd__other', 'mcp__sdd__resource']) expect(sddToolAccess(name, catalog)).toBe('other');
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
    expect((await reader.read()).get('use')).toEqual({ writes: false });
    write(true, 2000);
    expect((await reader.read()).get('use')).toEqual({ writes: true });
  });

  it('answers an empty catalog when the file is missing or broken', async () => {
    const reader = createSddCatalogReader(root);
    expect((await reader.read()).size).toBe(0);
    fs.writeFileSync(path.join(root, 'sdd', 'commands.json'), '{');
    expect((await reader.read()).size).toBe(0);
  });
});
