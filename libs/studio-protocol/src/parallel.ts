import { z } from 'zod';
import { Effort } from './domain';

export const MAX_RESERVATIONS = 256;
export const MAX_FORMAT_FILES = 512;
export const MAX_FIX_FILES = 200;

export const FixType = z.enum(['HOTFIX', 'BUGFIX', 'FIX', 'IMPROVEMENT']);
export type FixType = z.infer<typeof FixType>;

export const FixSeverity = z.enum(['critical', 'high', 'medium', 'low']);
export type FixSeverity = z.infer<typeof FixSeverity>;

export const FixId = z.string().regex(/^FIX-[a-z0-9-]+-\d{3,4}$/).max(120);
export type FixId = z.infer<typeof FixId>;

export const SpecRef = z.string().min(1).max(160).regex(/^[a-z0-9][a-z0-9-]*$/);

export const FixFilePath = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !value.startsWith('/') && !value.includes('\\') && !value.split('/').includes('..'), { message: 'relative path without ..' });

export const FixModel = z.string().regex(/^(haiku|sonnet|opus|fable|(claude|gemini|copilot)\/[a-z0-9][a-z0-9.-]*)$/);

export const FixAuthor = z.string().regex(/^[a-z0-9][a-z0-9-]{0,38}$/i);

export const KitFixOpenRequest = z.object({
  spec: SpecRef.nullable(),
  title: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((value) => !value.startsWith('-'), { message: 'title must not start with -' })
    .refine((value) => !/[\r\n\u2028\u2029]/.test(value), { message: 'title must be a single line' }),
  type: FixType,
  severity: FixSeverity,
  description: z.string().max(2000).optional(),
  author: FixAuthor.optional(),
});
export type KitFixOpenRequest = z.infer<typeof KitFixOpenRequest>;

export const KitFixCloseFields = z.object({
  fix: FixId,
  files: z.array(FixFilePath).min(1).max(MAX_FIX_FILES),
  tokens: z.number().int().positive().optional(),
  tokensIn: z.number().int().nonnegative().optional(),
  tokensOut: z.number().int().nonnegative().optional(),
  model: FixModel,
  effort: Effort,
  agent: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  source: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/).optional(),
  approx: z.boolean().optional(),
  test: z.string().max(500).optional(),
});

type FixUsageFields = Pick<z.infer<typeof KitFixCloseFields>, 'tokens' | 'tokensIn' | 'tokensOut'>;

export const hasSingleUsageForm = ({ tokens, tokensIn, tokensOut }: FixUsageFields): boolean =>
  tokens !== undefined ? tokensIn === undefined && tokensOut === undefined : tokensIn !== undefined && tokensOut !== undefined;

export const usageFormRequired = { message: 'tokens or tokensIn+tokensOut', path: ['tokens'] };

export const KitFixCloseRequest = KitFixCloseFields.refine(hasSingleUsageForm, usageFormRequired);
export type KitFixCloseRequest = z.infer<typeof KitFixCloseRequest>;

export const KitFixResult = z.object({
  ok: z.boolean(),
  fix: FixId.optional().catch(undefined),
  document: z.string().max(512).optional().catch(undefined),
  marker: z.string().max(1024).optional().catch(undefined),
  error: z.string().max(4096).optional().catch(undefined),
});
export type KitFixResult = z.infer<typeof KitFixResult>;

const IdRange = z.object({ from: z.number().int().positive(), to: z.number().int().positive() });

export const KitReservation = z.object({
  spec: z.string().max(160),
  app: z.string().max(120).catch(''),
  created_at: z.string().max(40),
  ep: IdRange.optional().catch(undefined),
  comp: IdRange.optional().catch(undefined),
  migration: z.string().max(16).optional().catch(undefined),
  worktree: z.string().max(1024).optional().catch(undefined),
  status: z.string().max(32).optional().catch(undefined),
});
export type KitReservation = z.infer<typeof KitReservation>;

export const KitReservations = z.object({
  policy: z.enum(['warn', 'block']).catch('warn'),
  reservations: z.array(KitReservation).max(MAX_RESERVATIONS),
});
export type KitReservations = z.infer<typeof KitReservations>;

export const KitReserveRequest = z.object({
  spec: SpecRef,
  app: z.string().regex(/^\S{1,120}$/).optional(),
  ep: z.number().int().min(1).max(500).optional(),
  comp: z.number().int().min(1).max(500).optional(),
  migration: z.boolean().optional(),
});
export type KitReserveRequest = z.infer<typeof KitReserveRequest>;

export const KitReleaseRequest = z.object({ spec: SpecRef, app: z.string().regex(/^\S{1,120}$/).optional() });
export type KitReleaseRequest = z.infer<typeof KitReleaseRequest>;

export const MergeDriverState = z.enum(['ok', 'outdated', 'script missing', 'missing']);
export type MergeDriverState = z.infer<typeof MergeDriverState>;

const OptionalDriverState = MergeDriverState.optional().catch(undefined);

export const KitMergeDrivers = z.object({
  drivers: z.object({ json: z.boolean(), constitution: z.boolean(), generated: z.boolean() }),
  states: z.object({ json: OptionalDriverState, constitution: OptionalDriverState, generated: OptionalDriverState }).optional().catch(undefined),
  attributes: z.boolean(),
  repository: z.boolean().catch(true),
  node: z.boolean().optional().catch(undefined),
});
export type KitMergeDrivers = z.infer<typeof KitMergeDrivers>;

export const KitRegistryFormat = z.object({
  files: z.array(z.string().max(512)).max(MAX_FORMAT_FILES),
});
export type KitRegistryFormat = z.infer<typeof KitRegistryFormat>;

export const VERIFY_MAX_WORKERS_LIMIT = 64;
