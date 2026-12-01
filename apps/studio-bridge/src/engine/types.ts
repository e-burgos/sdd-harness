import type { AttachmentRef, Author, ContextUsage, KnownProvider, ThreadEvent, ThreadOptions } from '@sdd-studio/protocol';

export type PromptBlock = { kind: 'text'; text: string } | { kind: 'attachment'; ref: AttachmentRef };

export interface TurnPrompt {
  text: string;
  preamble: string[];
  blocks: PromptBlock[];
}

export interface OutgoingMessage {
  id: string;
  prompt: TurnPrompt;
}

export const plainPrompt = (text: string): TurnPrompt => ({ text, preamble: [], blocks: [] });

export interface EngineTurnInput {
  threadId: string;
  prompts: OutgoingMessage[];
  options: ThreadOptions;
  resumeSessionId: string | null;
  cwd: string;
  systemPrefix?: string;
}

export interface ApprovalRequest {
  toolName: string;
  input: Record<string, unknown>;
  author: Author;
  toolUseId: string | null;
}

export type ApprovalDecision = { behavior: 'allow'; updatedInput?: Record<string, unknown> } | { behavior: 'deny'; message: string };

export type ToolVerdict = { kind: 'allow' } | { kind: 'warn'; reason: string } | { kind: 'deny'; reason: string };

export interface JudgeContext {
  author: Author;
  toolUseId: string | null;
}

export interface ToolRunContext {
  toolName: string;
  input: Record<string, unknown>;
  toolUseId: string;
  author: Author;
  output?: string;
  marker?: string;
}

export type ToolOutcome = 'ok' | 'failed' | 'interrupted';

export interface EngineInitInfo {
  plugins: { id: string; name: string; scope: string }[];
  mcpServers: { name: string; status: string; source: string }[];
  counts: { skills: number; agents: number; plugins: number; mcpServers: number; mcpTools: number };
}

export interface EngineCallbacks {
  emit(event: ThreadEvent): void;
  /**
   * Synchronous SPEC GATE check, independent of the permission mode and of `permissions.allow` rules:
   * engines call it before every tool use (SDK: PreToolUse hook). On deny the implementation already
   * announced the denial (approval.requested + approval.resolved deny).
   */
  judgeTool(toolName: string, input: Record<string, unknown>, ctx?: JudgeContext): ToolVerdict;
  onSessionId(id: string): void;
  onContextUsage?(usage: ContextUsage): void;
  onInit?(info: EngineInitInfo): void;
  requestApproval(request: ApprovalRequest, signal: AbortSignal): Promise<ApprovalDecision>;
  readAttachment(ref: AttachmentRef): Promise<Uint8Array | null>;
  collectPending(at: 'cut-point' | 'turn-end', opts?: { textOnly?: boolean }): OutgoingMessage[];
  revertPending(ids: string[]): void;
  beforeTool?(ctx: ToolRunContext): Promise<void>;
  afterTool?(ctx: ToolRunContext, outcome: ToolOutcome): Promise<void>;
  rebaseTool?(toolUseId: string): void;
  cancelTool?(toolUseId: string): void;
}

export interface EngineTurn {
  done: Promise<void>;
  interrupt(): Promise<void>;
}

/** Engine boundary: the web app and the SessionManager never see SDK types. */
export interface AgentEngine {
  readonly name: string;
  readonly provider: KnownProvider;
  startTurn(input: EngineTurnInput, callbacks: EngineCallbacks): EngineTurn;
  readSessionTitle?(sessionId: string, cwd: string): Promise<string | null>;
}
