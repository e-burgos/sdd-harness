import { z } from 'zod';
import { AttachmentMime, AttachmentUpload, PromptRefs, Sha256 } from './attachments';
import { AuthPreference, ChannelId, DevProfile, MAX_QUESTIONS, QuestionAnswer, ThreadLinkRef, ThreadLinkTarget, ThreadOptions } from './domain';
import { ClaudeToolsConfig, ClaudeToolsRevision, ClaudeToolsScope } from './claude-tools';
import { GithubConnectRequest } from './github';
import { KitIntegrationId, ToolsChange } from './kit';
import { FILE_SEARCH_MAX, MAX_ATTACHMENTS } from './limits';
import { hasSingleUsageForm, KitFixCloseFields, KitFixOpenRequest, usageFormRequired, KitReleaseRequest, KitReserveRequest, VERIFY_MAX_WORKERS_LIMIT } from './parallel';
import { ToolsRevision, VerifyLevel } from './snapshot';
import { AbsPathInput, ConfigDraft, GenerationId } from './wizard';

const Id = z.string().min(1).max(64);
const Text = z.string().max(100_000);
const SafeArg = z.string().regex(/^[A-Za-z0-9._-]{1,80}$/);
const cmd = <T extends string>(name: T) => ({ kind: z.literal('command'), id: Id, cmd: z.literal(name) });

const MessageBody = {
  text: Text,
  attachments: z.array(AttachmentUpload).max(MAX_ATTACHMENTS).default([]),
  refs: PromptRefs.default({ agents: [], skills: [] }),
};
const hasContent = (message: { text: string; attachments: unknown[] }) =>
  message.text.trim().length > 0 || message.attachments.length > 0;
const contentRequired = { message: 'text or attachments required', path: ['text'] };

export const KitCommandName = z.enum(['gate', 'validate', 'rebuild-tasks-index', 'rebuild-catalog']);
export type KitCommandName = z.infer<typeof KitCommandName>;

export const ClientCommand = z.discriminatedUnion('cmd', [
  z.object({ ...cmd('workspace.snapshot') }),
  z.object({ ...cmd('presence.get') }),
  z.object({ ...cmd('workspace.readFile'), path: z.string().min(1).max(512) }),
  z
    .object({ ...cmd('thread.create'), channelId: ChannelId, options: ThreadOptions, link: ThreadLinkTarget.optional(), ...MessageBody })
    .refine(hasContent, contentRequired),
  z.object({ ...cmd('thread.send'), threadId: Id, ...MessageBody }).refine(hasContent, contentRequired),
  z.object({ ...cmd('thread.pending.edit'), threadId: Id, pendingId: Id, text: Text }),
  z.object({ ...cmd('thread.pending.remove'), threadId: Id, pendingId: Id }),
  z.object({ ...cmd('thread.pending.flush'), threadId: Id }),
  z.object({ ...cmd('thread.setLink'), threadId: Id, link: ThreadLinkTarget }),
  z.object({
    ...cmd('thread.updateLinks'),
    threadId: Id,
    add: z.array(ThreadLinkRef).max(8).default([]),
    remove: z.array(ThreadLinkRef).max(8).default([]),
  }),
  z.object({
    ...cmd('workspace.searchFiles'),
    query: z.string().max(200),
    limit: z.number().int().min(1).max(FILE_SEARCH_MAX).default(30),
  }),
  z.object({ ...cmd('attachment.get'), sha256: Sha256, mime: AttachmentMime }),
  z.object({ ...cmd('thread.interrupt'), threadId: Id }),
  z.object({ ...cmd('thread.setOptions'), threadId: Id, options: ThreadOptions.omit({ agent: true }).partial() }),
  z.object({ ...cmd('thread.list'), channelId: ChannelId.optional() }),
  z.object({
    ...cmd('thread.history'),
    threadId: Id,
    sinceSeq: z.number().int().nonnegative(),
    includeDocumentTouched: z.boolean().default(false),
    includeQuestions: z.boolean().default(false),
  }),
  z.object({
    ...cmd('channel.botHistory'),
    channelId: ChannelId,
    limit: z.number().int().min(1).max(200),
    includeKitEvents: z.boolean().default(false),
  }),
  z.object({ ...cmd('kit.index') }),
  z.object({ ...cmd('kit.rtkGain') }),
  z.object({ ...cmd('kit.tools.set'), change: ToolsChange, expectedRevision: ToolsRevision }),
  z.object({ ...cmd('kit.integration.status'), integration: KitIntegrationId }),
  z.object({ ...cmd('kit.integration.set'), integration: KitIntegrationId, enabled: z.boolean() }),
  z.object({
    ...cmd('kit.verify.run'),
    app: z.string().regex(/^\S{1,120}$/),
    level: VerifyLevel,
    spec: SafeArg.optional(),
    cycle: z.string().regex(/^cycle-\d{2}$/).optional(),
    unit: z.string().regex(/^(TASK-\d{3,}|B-\d{2})$/).optional(),
    maxWorkers: z.number().int().min(1).max(VERIFY_MAX_WORKERS_LIMIT).optional(),
  }),
  z.object({ ...cmd('kit.pack.stats'), spec: z.string().regex(/^spec-[a-z0-9-]{1,120}$/), cycle: z.string().regex(/^cycle-\d{2}$/) }),
  z.object({ ...cmd('kit.gate.check'), spec: z.string().min(1).max(160).regex(/^[a-z0-9-]+$/), cycle: z.string().regex(/^cycle-\d{2}$/).optional() }),
  z.object({ ...cmd('kit.fix.open'), ...KitFixOpenRequest.shape }),
  z.object({ ...cmd('kit.fix.close'), ...KitFixCloseFields.shape }).refine(hasSingleUsageForm, usageFormRequired),
  z.object({ ...cmd('kit.reservations.list') }),
  z.object({ ...cmd('kit.reservations.reserve'), ...KitReserveRequest.shape }),
  z.object({ ...cmd('kit.reservations.release'), ...KitReleaseRequest.shape }),
  z.object({ ...cmd('kit.reservations.prune') }),
  z.object({ ...cmd('kit.mergeDrivers.status') }),
  z.object({ ...cmd('kit.mergeDrivers.install') }),
  z.object({ ...cmd('kit.format.check') }),
  z.object({ ...cmd('kit.format.apply') }),
  z.object({ ...cmd('kit.mcp.status') }),
  z.object({ ...cmd('kit.mcp.enable'), enabled: z.boolean() }),
  z.object({ ...cmd('kit.mcp.project') }),
  z.object({ ...cmd('kit.mcp.repair') }),
  z.object({ ...cmd('kit.mcp.install') }),
  z.object({ ...cmd('kit.mcp.decline') }),
  z.object({ ...cmd('claude.tools.get') }),
  z.object({
    ...cmd('claude.tools.set'),
    config: ClaudeToolsConfig,
    expectedRevision: ClaudeToolsRevision,
    scope: ClaudeToolsScope.optional(),
  }),
  z.object({ ...cmd('claude.tools.useGlobal'), expectedRevision: ClaudeToolsRevision }),
  z.object({ ...cmd('claude.inventory.refresh') }),
  z.object({ ...cmd('claude.browser.check'), force: z.boolean().optional() }),
  z.object({ ...cmd('claude.browser.openSettings') }),
  z.object({ ...cmd('claude.mcp.login'), name: z.string().min(1).max(200) }),
  z.object({ ...cmd('claude.mcp.reconnect'), name: z.string().min(1).max(200) }),
  z.object({
    ...cmd('approval.respond'),
    approvalId: Id,
    decision: z.enum(['allow', 'deny']),
    reason: z.string().max(2000).optional(),
    scope: z.enum(['once', 'thread']),
  }),
  z.object({
    ...cmd('question.answer'),
    questionId: Id,
    answers: z.array(QuestionAnswer).max(MAX_QUESTIONS).default([]),
    decline: z.boolean().default(false),
  }),
  z.object({ ...cmd('profile.set'), profile: DevProfile }),
  z.object({ ...cmd('command.run'), name: KitCommandName, args: z.array(SafeArg).max(4) }),
  // Held in bridge memory only (never persisted or logged). null = back to ANTHROPIC_API_KEY / local login.
  z.object({ ...cmd('auth.set'), apiKey: z.string().regex(/^\S{20,512}$/).nullable(), mode: AuthPreference.optional() }),
  z.object({ ...cmd('auth.status') }),
  z.object({ ...cmd('auth.login') }),
  z.object({ ...cmd('auth.logout') }),
  z.object({ ...cmd('wizard.catalog') }),
  z.object({ ...cmd('wizard.preflight') }),
  z.object({ ...cmd('wizard.validate'), config: ConfigDraft }),
  z.object({ ...cmd('wizard.listDirs'), path: AbsPathInput.optional(), showHidden: z.boolean().default(false) }),
  z.object({ ...cmd('wizard.checkTarget'), path: AbsPathInput }),
  z.object({
    ...cmd('wizard.generate'),
    config: ConfigDraft,
    path: AbsPathInput,
    fingerprint: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  }),
  z.object({
    ...cmd('wizard.generation.get'),
    generationId: GenerationId.optional(),
    sinceSeq: z.number().int().nonnegative().default(0),
  }),
  z.object({ ...cmd('wizard.generation.cancel'), generationId: GenerationId }),
  z.object({ ...cmd('wizard.reveal'), generationId: GenerationId }),
  z.object({ ...cmd('workspace.open'), generationId: GenerationId }),
  z.object({ ...cmd('github.status'), generationId: GenerationId.optional() }),
  z.object({ ...cmd('github.connect'), ...GithubConnectRequest.shape }),
]);
export type ClientCommand = z.infer<typeof ClientCommand>;

export const ErrorCode = z.enum(['bad-request', 'not-found', 'bad-path', 'conflict', 'internal']);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const CommandResult = z.union([
  z.object({ kind: z.literal('result'), id: z.string(), ok: z.literal(true), data: z.unknown() }),
  z.object({
    kind: z.literal('result'),
    id: z.string(),
    ok: z.literal(false),
    error: z.object({ code: ErrorCode, message: z.string() }),
  }),
]);
export type CommandResult = z.infer<typeof CommandResult>;

export const SendResult = z.discriminatedUnion('delivery', [
  z.object({ delivery: z.literal('started') }),
  z.object({ delivery: z.literal('pending'), pendingId: z.string().min(1) }),
]);
export type SendResult = z.infer<typeof SendResult>;

export const FileSearchResult = z.object({
  query: z.string(),
  files: z.array(z.object({ path: z.string().min(1).max(1024) })).max(FILE_SEARCH_MAX),
  truncated: z.boolean(),
  source: z.enum(['git', 'walk']),
});
export type FileSearchResult = z.infer<typeof FileSearchResult>;
