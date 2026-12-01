'use client';

import { Button, Input, Textarea } from '@e-burgos/tucu-ui';
import { KitFixResult } from '@sdd-studio/protocol';
import { useEffect, useMemo, useState } from 'react';
import { GithubStatus } from '@sdd-studio/protocol';
import { readFixAuthor, writeFixAuthor } from '@/lib/fix-author';
import { useJustCreatedFix } from '@/lib/just-created-fix';
import { bridgeErrorText } from '@/lib/bridge/error-text';
import { useT } from '@/lib/i18n/i18n';
import type { Dict } from '@/lib/i18n/es';
import { FIX_SEVERITIES, FIX_TYPES, REPO_FIX, emptyOpenForm, openRequestOf, type OpenFixForm } from '@/lib/parallel-form';
import { useNav } from '@/lib/nav/use-nav';
import { useBridge, useStudio } from '../../BridgeProvider';
import { HelpSelect } from '../../HelpSelect';

export const NEW_FIX_SELECTION = 'new';

type Opened = { id: string; document: string | undefined };

export function FixOpenForm() {
  const { t } = useT();
  const { client } = useBridge();
  const select = useNav((s) => s.select);
  const specs = useStudio((s) => s.snapshot?.specs ?? []);
  const project = useStudio((s) => s.snapshot?.project ?? '');
  const markCreated = useJustCreatedFix((s) => s.mark);
  const [form, setForm] = useState<OpenFixForm>(() => ({ ...emptyOpenForm(), author: readFixAuthor(project) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);

  useEffect(() => {
    if (readFixAuthor(project) || !client.supports('github')) return;
    let alive = true;
    client.request({ cmd: 'github.status' }).then(
      (raw) => {
        const user = GithubStatus.safeParse(raw);
        if (alive && user.success && user.data.gh.user) setForm((current) => (current.author ? current : { ...current, author: user.data.gh.user ?? '' }));
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [client, project]);
  const request = openRequestOf(form);
  const set = <K extends keyof OpenFixForm>(key: K, value: OpenFixForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const specOptions = useMemo(() => [{ value: REPO_FIX, label: t('parallel.fix.repo') }, ...specs.map((spec) => ({ value: spec.id, label: spec.id }))], [specs, t]);

  const submit = async () => {
    if (!request.success || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = KitFixResult.parse(await client.request({ cmd: 'kit.fix.open', ...request.data }));
      if (result.ok && result.fix) {
        writeFixAuthor(project, form.author.trim());
        markCreated(result.fix);
        select('fixes', result.fix);
        setOpened({ id: result.fix, document: result.document });
      }
      else setError(result.error ?? '');
    } catch (e) {
      setError(bridgeErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  if (opened) {
    return (
      <section data-testid="fix-open-done" className="mx-auto flex h-full w-full max-w-3xl flex-col gap-3 p-6">
        <h1 className="text-title font-semibold text-ink-50">{t('parallel.fix.newTitle')}</h1>
        <p role="status" className="text-copy text-ink-100">
          {t('parallel.fix.created', { id: opened.id })}
        </p>
        {opened.document && <p className="font-mono text-small text-ink-400">{opened.document}</p>}
        <div>
          <Button type="button" size="small" onClick={() => select('fixes', opened.id)}>
            {opened.id}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <form
      data-testid="fix-open-form"
      aria-label={t('parallel.fix.newTitle')}
      className="mx-auto flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto p-6 text-small"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-title font-semibold text-ink-50">{t('parallel.fix.newTitle')}</h1>
        <p className="text-copy text-ink-400">{t('parallel.fix.newHint')}</p>
      </header>
      <div className="flex flex-wrap items-center gap-2 text-ink-300">
        <span>{t('parallel.fix.spec')}</span>
        <HelpSelect label={t('parallel.fix.spec')} help={t('parallel.fix.specHelp')} value={form.spec} options={specOptions} onChange={(value) => set('spec', value)} searchable disabled={busy} className="max-w-[24rem]" />
      </div>
      <label className="flex flex-col gap-1 text-ink-300">
        {t('parallel.fix.title')}
        <Input data-testid="fix-title" aria-label={t('parallel.fix.title')} value={form.title} disabled={busy} onChange={(event) => set('title', event.target.value)} inputClassName="h-auto sm:h-auto rounded-md px-2 py-1 text-ui" />
      </label>
      {form.title !== '' && !request.success && (
        <p role="alert" className="text-meta text-roseish">
          {t('parallel.fix.titleRequired')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4 text-ink-300">
        <span className="flex items-center gap-2">
          {t('parallel.fix.type')}
          <HelpSelect label={t('parallel.fix.type')} help={t('parallel.fix.typeHelp')} value={form.type} options={FIX_TYPES.map((type) => ({ value: type, label: type }))} onChange={(value) => set('type', value as OpenFixForm['type'])} disabled={busy} />
        </span>
        <span className="flex items-center gap-2">
          {t('parallel.fix.severity')}
          <HelpSelect
            label={t('parallel.fix.severity')}
            help={t('parallel.fix.severityHelp')}
            value={form.severity}
            options={FIX_SEVERITIES.map((severity) => ({ value: severity, label: t(`fixes.severity.${severity}` as keyof Dict) }))}
            onChange={(value) => set('severity', value as OpenFixForm['severity'])}
            disabled={busy}
          />
        </span>
      </div>
      <label className="flex flex-col gap-1 text-ink-300">
        {t('parallel.fix.description')}
        <Textarea data-testid="fix-description" aria-label={t('parallel.fix.description')} value={form.description} rows={4} maxLength={2000} disabled={busy} onChange={(event) => set('description', event.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-ink-300">
        {t('parallel.fix.author')}
        <Input data-testid="fix-author" aria-label={t('parallel.fix.author')} value={form.author} disabled={busy} spellCheck={false} onChange={(event) => set('author', event.target.value)} inputClassName="h-auto sm:h-auto rounded-md px-2 py-1 text-ui" />
        <span className="text-meta text-ink-500">{t('parallel.fix.authorHint')}</span>
      </label>
      {form.author.trim() !== '' && !request.success && request.error.issues.some((issue) => issue.path[0] === 'author') && (
        <p role="alert" className="text-meta text-roseish">
          {t('parallel.fix.authorInvalid')}
        </p>
      )}
      {error !== null && (
        <p role="alert" data-testid="fix-open-error" className="text-copy text-roseish">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="tiny" variant="outline" disabled={busy || !request.success}>
          {t(busy ? 'parallel.fix.creating' : 'parallel.fix.create')}
        </Button>
        <Button type="button" size="tiny" variant="transparent" color="gray" disabled={busy} onClick={() => select('fixes', null)}>
          {t('parallel.fix.cancel')}
        </Button>
      </div>
    </form>
  );
}
