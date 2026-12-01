import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { SDD_MCP_TOOL_PREFIX } from '../engine/sdd-mcp';
import { realPathOf } from '../workspace/worktrees';

export type SddToolAccess = 'read' | 'write' | 'other';

export type SddCatalog = ReadonlyMap<string, { writes: boolean; binds: boolean }>;

export interface WorkspaceScope {
  roots: readonly string[];
  name: string | null;
}

const READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['projects', 'status', 'context']);
const FALLBACK_BINDING_TOOLS: ReadonlySet<string> = new Set(['use', 'gate', 'fix_open']);
const TOOL_NAME_PREFIX = 'sdd_';
const KIT_TOOL_PREFIX = `${SDD_MCP_TOOL_PREFIX}${TOOL_NAME_PREFIX}`;

export function parseSddCatalog(raw: string): SddCatalog {
  const commands = (JSON.parse(raw) as { commands?: unknown }).commands;
  const entries = Array.isArray(commands) ? commands : [];
  return new Map(
    entries.flatMap((entry: { name?: unknown; writes?: unknown; binds?: unknown }) =>
      typeof entry?.name === 'string' ? [[entry.name, { writes: entry.writes !== false, binds: entry.binds === true }] as const] : [],
    ),
  );
}

export const sddToolName = (toolName: string): string | null => (toolName.startsWith(KIT_TOOL_PREFIX) ? toolName.slice(KIT_TOOL_PREFIX.length) : null);

export function bindsSession(toolName: string, catalog: SddCatalog): boolean {
  const name = sddToolName(toolName);
  if (name === null) return false;
  return catalog.size === 0 ? FALLBACK_BINDING_TOOLS.has(name) : catalog.get(name)?.binds === true;
}

export function sddToolAccess(toolName: string, catalog: SddCatalog, projectOutside = false): SddToolAccess {
  const name = sddToolName(toolName);
  if (name === null) return 'other';
  if (projectOutside) return 'write';
  if (READ_ONLY_TOOLS.has(name)) return 'read';
  const entry = catalog.get(name);
  return entry && !entry.writes ? 'read' : 'write';
}

const isWithin = (target: string, root: string): boolean => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

export function projectPointsOutside(project: unknown, scope: WorkspaceScope): boolean {
  if (project === undefined || project === null || project === '') return false;
  if (typeof project !== 'string') return true;
  if (!path.isAbsolute(project)) return project !== scope.name;
  const target = realPathOf(project);
  return !scope.roots.some((root) => isWithin(target, realPathOf(root)));
}

export interface SddCatalogReader {
  read(): Promise<SddCatalog>;
}

export function createSddCatalogReader(root: string): SddCatalogReader {
  const file = path.join(root, 'sdd', 'commands.json');
  let cached: { mtimeMs: number; catalog: SddCatalog } | null = null;
  return {
    async read() {
      try {
        const { mtimeMs } = await stat(file);
        if (cached?.mtimeMs === mtimeMs) return cached.catalog;
        cached = { mtimeMs, catalog: parseSddCatalog(await readFile(file, 'utf8')) };
        return cached.catalog;
      } catch {
        cached = null;
        return new Map();
      }
    },
  };
}
