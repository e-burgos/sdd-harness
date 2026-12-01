'use client';

import type { FixSummary } from '@sdd-studio/protocol';
import { FileText, MessagesSquare } from 'lucide-react';
import { Button } from '@e-burgos/tucu-ui';
import { useMemo, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n/i18n';
import type { Dict } from '@/lib/i18n/es';
import { useNav } from '@/lib/nav/use-nav';
import { isFixOpen } from '@/lib/sdd-status';
import { useJustCreatedFix } from '@/lib/just-created-fix';
import { useBridgeFeatures } from '@/lib/use-bridge-features';
import { ROW_ICON } from '@/lib/typography-tokens';
import { DocumentViewerModal } from '../../mission-control/DocumentViewerModal';
import { PanelRow } from '../../shell/PanelRow';
import { CopyText } from '../kit/CopyText';
import { FixCloseForm } from './FixCloseForm';
import { FixFacts } from './FixFacts';
import { documentOfFix, threadsOfFix } from './fix-model';
import { useFixes } from './use-fixes';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1 border-t border-foreground/10 pt-3">
      <h3 className="text-small font-medium text-ink-400">{title}</h3>
      {children}
    </section>
  );
}

export function FixCard({ fix }: { fix: FixSummary }) {
  const { t } = useT();
  const { snapshot, threads } = useFixes();
  const openHome = useNav((s) => s.openHome);
  const { supports } = useBridgeFeatures();
  const [viewing, setViewing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closedNotice, setClosedNotice] = useState(false);
  const justCreated = useJustCreatedFix((s) => s.id === fix.id);
  const canClose = supports('kit-parallel') && isFixOpen(fix);
  const document = documentOfFix(fix);
  const linked = useMemo(() => threadsOfFix(fix.id, threads), [fix.id, threads]);
  const specAvailable = fix.specId !== null && (snapshot?.specs.some((spec) => spec.id === fix.specId) ?? false);
  return (
    <article data-fix-card={fix.id} aria-label={fix.title} className="mx-auto flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-title font-semibold text-ink-50">{fix.title}</h1>
        <p className="font-mono text-small text-ink-400">{fix.id}</p>
      </header>
      <FixFacts fix={fix} specAvailable={specAvailable} layout="grid" />
      {justCreated && (
        <div data-testid="fix-bind-hint" className="flex flex-col gap-1">
          <p className="text-small text-ink-400">{t('parallel.fix.bindHint')}</p>
          <div className="flex items-center gap-2">
            <code className="rounded-md bg-ink-900 px-2 py-0.5 font-mono text-small text-ink-100">{`pnpm sdd:use ${fix.id}`}</code>
            <CopyText text={`pnpm sdd:use ${fix.id}`} label={t('parallel.fix.copyBind')} doneLabel={t('module.kit.cap.copied')} />
          </div>
        </div>
      )}
      {closedNotice && (
        <p role="status" data-testid="fix-closed-notice" className="text-copy text-ink-100">
          {t('parallel.fix.closed', { id: fix.id })}
        </p>
      )}
      {canClose && !closing && (
        <div>
          <Button type="button" size="tiny" variant="outline" color="gray" onClick={() => setClosing(true)}>
            {t('parallel.fix.close')}
          </Button>
        </div>
      )}
      {canClose && closing && (
        <FixCloseForm
          fix={fix}
          onCancel={() => setClosing(false)}
          onClosed={() => {
            setClosing(false);
            setClosedNotice(true);
          }}
        />
      )}
      <Section title={t('fixes.card.documents')}>
        {document === null ? (
          <p className="text-copy text-ink-400">{t('fixes.card.noDocuments')}</p>
        ) : (
          <PanelRow
            icon={FileText}
            label={document.name}
            meta={document.path}
            ariaLabel={t('fixes.card.openDocument', { name: document.name })}
            onClick={() => setViewing(true)}
          />
        )}
      </Section>
      <Section title={t('fixes.card.conversations')}>
        {linked.length === 0 ? (
          <p className="text-copy text-ink-400">{t('fixes.card.noConversations')}</p>
        ) : (
          <div className="flex flex-col gap-px">
            {linked.map((info) => (
              <PanelRow
                key={info.id}
                icon={MessagesSquare}
                label={info.title}
                meta={t(`status.${info.status}` as keyof Dict)}
                ariaLabel={t('fixes.card.openThread', { title: info.title })}
                onClick={() => openHome({ kind: 'thread', threadId: info.id })}
              />
            ))}
          </div>
        )}
      </Section>
      {document !== null && viewing && <DocumentViewerModal document={document} onClose={() => setViewing(false)} />}
    </article>
  );
}
