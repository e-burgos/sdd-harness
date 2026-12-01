'use client';

import { Button, Checkbox, Input, Textarea } from '@e-burgos/tucu-ui';
import { KitFixResult, type FixSummary } from '@sdd-studio/protocol';
import { useState } from 'react';
import { bridgeErrorText } from '@/lib/bridge/error-text';
import { useT } from '@/lib/i18n/i18n';
import { FIX_AGENTS, FIX_EFFORTS, FIX_MODELS, closeRequestOf, emptyCloseForm, invalidFiles, splitFiles, type CloseFixForm } from '@/lib/parallel-form';
import { useBridge } from '../../BridgeProvider';
import { HelpSelect } from '../../HelpSelect';

type Outcome = { kind: 'red'; message: string } | { kind: 'error'; message: string };

const tokensValid = (text: string): boolean => /^[1-9]\d*$/.test(text.trim());

export function FixCloseForm({ fix, onClosed, onCancel }: { fix: FixSummary; onClosed: () => void; onCancel: () => void }) {
  const { t } = useT();
  const { client } = useBridge();
  const [form, setForm] = useState<CloseFixForm>(emptyCloseForm);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const set = <K extends keyof CloseFixForm>(key: K, value: CloseFixForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const files = splitFiles(form.files);
  const badFiles = invalidFiles(files);
  const request = closeRequestOf(fix.id, form);
  const ready = request.success && badFiles.length === 0 && tokensValid(form.tokens);

  const submit = async () => {
    if (!request.success || !ready || busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      const result = KitFixResult.parse(await client.request({ cmd: 'kit.fix.close', ...request.data }));
      if (result.ok) {
        onClosed();
      } else {
        setOutcome(result.fix ? { kind: 'red', message: result.error ?? '' } : { kind: 'error', message: result.error ?? '' });
      }
    } catch (e) {
      setOutcome({ kind: 'error', message: bridgeErrorText(e, t) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      data-testid="fix-close-form"
      aria-label={t('parallel.fix.closeTitle', { id: fix.id })}
      className="flex flex-col gap-3 rounded-xl border border-foreground/10 bg-ink-900 p-4 text-small"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h2 className="text-copy font-medium text-ink-100">{t('parallel.fix.closeTitle', { id: fix.id })}</h2>
      <label className="flex flex-col gap-1 text-ink-300">
        {t('parallel.fix.files')}
        <Textarea data-testid="fix-close-files" aria-label={t('parallel.fix.files')} value={form.files} rows={3} disabled={busy} spellCheck={false} onChange={(event) => set('files', event.target.value)} />
        <span className="text-meta text-ink-500">{t('parallel.fix.filesHint')}</span>
      </label>
      {badFiles.length > 0 && (
        <p role="alert" className="text-meta text-roseish">
          {t('parallel.fix.filesInvalid', { files: badFiles.join(', ') })}
        </p>
      )}
      <label className="flex w-48 flex-col gap-1 text-ink-300">
        {t('parallel.fix.tokens')}
        <Input data-testid="fix-close-tokens" aria-label={t('parallel.fix.tokens')} value={form.tokens} inputMode="numeric" disabled={busy} onChange={(event) => set('tokens', event.target.value)} inputClassName="h-auto sm:h-auto rounded-md px-2 py-1 text-ui" />
      </label>
      {form.tokens !== '' && !tokensValid(form.tokens) && (
        <p role="alert" className="text-meta text-roseish">
          {t('parallel.fix.tokensInvalid')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4 text-ink-300">
        <span className="flex items-center gap-2">
          {t('parallel.fix.model')}
          <HelpSelect label={t('parallel.fix.model')} help={t('parallel.fix.modelHelp')} value={form.model} options={FIX_MODELS.map((model) => ({ value: model, label: model }))} onChange={(value) => set('model', value as CloseFixForm['model'])} disabled={busy} />
        </span>
        <span className="flex items-center gap-2">
          {t('parallel.fix.effort')}
          <HelpSelect label={t('parallel.fix.effort')} help={t('parallel.fix.effortHelp')} value={form.effort} options={FIX_EFFORTS.map((effort) => ({ value: effort, label: effort }))} onChange={(value) => set('effort', value as CloseFixForm['effort'])} disabled={busy} />
        </span>
        <span className="flex items-center gap-2">
          {t('parallel.fix.agent')}
          <HelpSelect label={t('parallel.fix.agent')} help={t('parallel.fix.agentHelp')} value={form.agent} options={FIX_AGENTS.map((agent) => ({ value: agent, label: agent }))} onChange={(value) => set('agent', value as CloseFixForm['agent'])} disabled={busy} />
        </span>
      </div>
      <Checkbox size="sm" aria-label={t('parallel.fix.approx')} checked={form.approx} disabled={busy} onChange={(event) => set('approx', event.target.checked)} label={t('parallel.fix.approx')} labelClassName="text-meta text-ink-300" />
      <label className="flex flex-col gap-1 text-ink-300">
        {t('parallel.fix.test')}
        <Input data-testid="fix-close-test" aria-label={t('parallel.fix.test')} value={form.test} maxLength={500} disabled={busy} onChange={(event) => set('test', event.target.value)} inputClassName="h-auto sm:h-auto rounded-md px-2 py-1 text-ui" />
      </label>
      {outcome?.kind === 'error' && (
        <p role="alert" data-testid="fix-close-error" className="text-copy text-roseish">
          {outcome.message}
        </p>
      )}
      {outcome?.kind === 'red' && (
        <p role="alert" data-testid="fix-close-red" className="text-copy text-amberish">
          {t('parallel.fix.validationRed', { id: fix.id, message: outcome.message })}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="tiny" variant="outline" disabled={busy || !ready}>
          {t(busy ? 'parallel.fix.closing' : 'parallel.fix.submitClose')}
        </Button>
        <Button type="button" size="tiny" variant="transparent" color="gray" disabled={busy} onClick={onCancel}>
          {t('parallel.fix.cancel')}
        </Button>
      </div>
    </form>
  );
}
