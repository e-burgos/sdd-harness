import { existsSync } from 'node:fs';
import path from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { KitToolsState } from '@sdd-studio/protocol';

export const SDD_MCP_SERVER_NAME = 'sdd';
export const SDD_MCP_TOOL_PREFIX = `mcp__${SDD_MCP_SERVER_NAME}__`;

export const SDD_KIT_LINE =
  '**Operar el kit:** el repo usa el kit SDD (`sdd/`). Operalo con el MCP `sdd` (`sdd_status` primero) o con `pnpm sdd:*`; playbooks por situación y por rol en la skill `sdd-kit`.';

const serverScript = (root: string): string => path.join(root, 'sdd', 'scripts', 'sdd-mcp.mjs');

export function isSddMcpActive(root: string, tools: Pick<KitToolsState, 'sddMcpEnabled'> | undefined): boolean {
  return tools?.sddMcpEnabled !== false && existsSync(serverScript(root));
}

export function isSddMcpAnnounced(
  root: string,
  tools: Pick<KitToolsState, 'sddMcpEnabled'> | undefined,
  disabledMcpServers: readonly string[],
): boolean {
  return !disabledMcpServers.includes(SDD_MCP_SERVER_NAME) && isSddMcpActive(root, tools);
}

export function sddMcpServer(root: string, tools: Pick<KitToolsState, 'sddMcpEnabled'> | undefined): McpServerConfig | null {
  if (!isSddMcpActive(root, tools)) return null;
  return { type: 'stdio', command: process.execPath, args: [serverScript(root)], env: { CLAUDE_PROJECT_DIR: root } };
}
