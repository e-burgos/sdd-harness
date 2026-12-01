import { z } from 'zod';

export const MAX_MCP_ROWS = 16;

export const KitMcpRow = z.object({
  file: z.string().max(256),
  state: z.string().max(64).catch('unknown'),
});
export type KitMcpRow = z.infer<typeof KitMcpRow>;

export const KitMcpUserRow = z.object({
  harness: z.string().max(64),
  state: z.string().max(64).catch('unknown'),
});
export type KitMcpUserRow = z.infer<typeof KitMcpUserRow>;

export const KitMcpDecision = z.enum(['accepted', 'declined']);
export type KitMcpDecision = z.infer<typeof KitMcpDecision>;

export const KitMcpStatus = z.object({
  enabled: z.boolean(),
  project: z.array(KitMcpRow).max(MAX_MCP_ROWS),
  server: z.object({
    ok: z.boolean(),
    version: z.string().max(40).optional().catch(undefined),
    tools: z.number().int().nonnegative().optional().catch(undefined),
  }),
  machine: z.object({
    decision: KitMcpDecision.nullable().catch(null),
    version: z.string().max(40).optional().catch(undefined),
    installed: z.boolean(),
    responds: z.boolean().nullable().catch(null),
  }),
  user: z.array(KitMcpUserRow).max(MAX_MCP_ROWS),
  projects: z.number().int().nonnegative().catch(0),
});
export type KitMcpStatus = z.infer<typeof KitMcpStatus>;
