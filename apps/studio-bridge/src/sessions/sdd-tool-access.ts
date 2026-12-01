import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { SDD_MCP_TOOL_PREFIX } from '../engine/sdd-mcp';

export type SddToolAccess = 'read' | 'write' | 'other';

export type SddCatalog = ReadonlyMap<string, { writes: boolean }>;

const READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['projects', 'status', 'context']);
const TOOL_NAME_PREFIX = 'sdd_';

export function parseSddCatalog(raw: string): SddCatalog {
  const commands = (JSON.parse(raw) as { commands?: unknown }).commands;
  const entries = Array.isArray(commands) ? commands : [];
  return new Map(
    entries.flatMap((entry: { name?: unknown; writes?: unknown }) =>
      typeof entry?.name === 'string' ? [[entry.name, { writes: entry.writes !== false }] as const] : [],
    ),
  );
}

export function sddToolAccess(toolName: string, catalog: SddCatalog): SddToolAccess {
  if (!toolName.startsWith(`${SDD_MCP_TOOL_PREFIX}${TOOL_NAME_PREFIX}`)) return 'other';
  const name = toolName.slice(SDD_MCP_TOOL_PREFIX.length + TOOL_NAME_PREFIX.length);
  if (READ_ONLY_TOOLS.has(name)) return 'read';
  const entry = catalog.get(name);
  return entry && !entry.writes ? 'read' : 'write';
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
