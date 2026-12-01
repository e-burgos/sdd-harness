import { FixFilePath, KitFixCloseRequest, KitFixOpenRequest, type KitReservation } from '@sdd-studio/protocol';

export const FIX_TYPES = ['HOTFIX', 'BUGFIX', 'FIX', 'IMPROVEMENT'] as const;
export const FIX_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export const FIX_AGENTS = ['orchestrator', 'functional', 'planner', 'architect', 'implementor-back', 'implementor-front', 'reviewer', 'steward'] as const;
export const FIX_MODELS = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export const FIX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const REPO_FIX = '-';

export const splitFiles = (text: string): string[] => [...new Set(text.split(/[\n,]/).map((line) => line.trim()).filter((line) => line.length > 0))];

export const invalidFiles = (files: readonly string[]): string[] => files.filter((file) => !FixFilePath.safeParse(file).success);

export interface OpenFixForm {
  spec: string;
  title: string;
  type: (typeof FIX_TYPES)[number];
  severity: (typeof FIX_SEVERITIES)[number];
  description: string;
  author: string;
}

export const emptyOpenForm = (): OpenFixForm => ({ spec: REPO_FIX, title: '', type: 'BUGFIX', severity: 'medium', description: '', author: '' });

export function openRequestOf(form: OpenFixForm) {
  const description = form.description.trim();
  const author = form.author.trim();
  return KitFixOpenRequest.safeParse({
    spec: form.spec === REPO_FIX ? null : form.spec,
    title: form.title,
    type: form.type,
    severity: form.severity,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
  });
}

export interface CloseFixForm {
  files: string;
  tokens: string;
  model: (typeof FIX_MODELS)[number];
  effort: (typeof FIX_EFFORTS)[number];
  agent: (typeof FIX_AGENTS)[number];
  approx: boolean;
  test: string;
}

export const emptyCloseForm = (): CloseFixForm => ({ files: '', tokens: '', model: 'sonnet', effort: 'medium', agent: 'orchestrator', approx: false, test: '' });

export function closeRequestOf(fix: string, form: CloseFixForm) {
  const test = form.test.trim();
  return KitFixCloseRequest.safeParse({
    fix,
    files: splitFiles(form.files),
    tokens: Number(form.tokens),
    model: form.model,
    effort: form.effort,
    agent: form.agent,
    ...(form.approx ? { approx: true } : {}),
    ...(test ? { test } : {}),
  });
}

export const idDigits = (value: number): string => String(value).padStart(value >= 1000 ? 4 : 3, '0');

export const formatRange = (prefix: string, range: { from: number; to: number }): string =>
  range.from === range.to ? `${prefix}-${idDigits(range.from)}` : `${prefix}-${idDigits(range.from)}–${prefix}-${idDigits(range.to)}`;

export interface ReservationPart {
  kind: 'ep' | 'comp' | 'migration';
  value: string;
}

export const reservationParts = (reservation: KitReservation): ReservationPart[] => [
  ...(reservation.ep ? [{ kind: 'ep' as const, value: formatRange('EP', reservation.ep) }] : []),
  ...(reservation.comp ? [{ kind: 'comp' as const, value: formatRange('COMP', reservation.comp) }] : []),
  ...(reservation.migration ? [{ kind: 'migration' as const, value: reservation.migration }] : []),
];

export const reservationsOfSpec = (reservations: readonly KitReservation[], spec: string): KitReservation[] => reservations.filter((reservation) => reservation.spec === spec);

export const parseWorkers = (text: string): number | null | 'invalid' => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isInteger(value) && value >= 1 && value <= 64 ? value : 'invalid';
};
