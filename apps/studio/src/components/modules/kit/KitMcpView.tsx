'use client';

import { Badge, Button, Switch } from '@e-burgos/tucu-ui';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n/i18n';
import { CenterFrame, Notice } from './KitParts';
import { useKitMcp, type KitMcp } from './use-kit-mcp';

const KNOWN_STATES = new Set(['registered', 'missing', 'absent', 'broken', 'custom']);

const toneOf = (state: string): 'success' | 'neutral' | 'warning' => (state === 'registered' ? 'success' : state === 'absent' ? 'neutral' : 'warning');

function SectionBlock({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section data-testid={id} aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-xl border border-foreground/10 bg-ink-900 p-4">
      <div>
        <h3 id={`${id}-title`} className="text-copy font-medium text-ink-100">
          {title}
        </h3>
        {description && <p className="text-small text-ink-300">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function StateRow({ label, state }: { label: string; state: string }) {
  const { t } = useT();
  const known = KNOWN_STATES.has(state) ? state : 'unknown';
  return (
    <li className="flex min-h-7 items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-mono text-copy text-ink-100" title={label}>
        {label}
      </span>
      <Badge variant="soft" size="micro" shape="pill" tone={toneOf(state)} className="px-2 py-0.5 font-mono text-micro">
        {t(`mcp.state.${known}` as Parameters<typeof t>[0])}
      </Badge>
    </li>
  );
}

function ProjectSection({ mcp }: { mcp: KitMcp }) {
  const { t } = useT();
  const { status, busy, open } = mcp;
  if (status === null) return null;
  const disabled = !open || busy !== null;
  return (
    <SectionBlock id="kit-mcp-project" title={t('mcp.project.title')} description={t('mcp.project.desc')}>
      <div className="flex items-center gap-2 text-small text-ink-300">
        <Switch checked={status.enabled} disabled={disabled} aria-label={t('mcp.project.switch')} onChange={(checked) => void mcp.setEnabled(checked)} />
        <span>{t(status.enabled ? 'mcp.project.enabledOn' : 'mcp.project.enabledOff')}</span>
      </div>
      <ul className="flex flex-col gap-1">
        {status.project.map((row) => (
          <StateRow key={row.file} label={row.file} state={row.state} />
        ))}
      </ul>
      <p data-testid="kit-mcp-server" className={`text-small ${status.server.ok ? 'text-ink-300' : 'text-amberish'}`}>
        {status.server.ok ? t('mcp.server.ok', { version: status.server.version ?? '?', tools: status.server.tools ?? 0 }) : t('mcp.server.down')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="small" variant="outline" disabled={disabled || !status.enabled} onClick={() => void mcp.registerProject()}>
          {t('mcp.project.register')}
        </Button>
        <Button type="button" size="small" variant="outline" disabled={disabled || !status.enabled} onClick={() => void mcp.repair()}>
          {t('mcp.project.repair')}
        </Button>
      </div>
    </SectionBlock>
  );
}

function MachineSection({ mcp }: { mcp: KitMcp }) {
  const { t } = useT();
  const { status, busy, open } = mcp;
  if (status === null) return null;
  const { machine } = status;
  const decision = machine.decision ?? 'pending';
  return (
    <SectionBlock id="kit-mcp-machine" title={t('mcp.machine.title')} description={t('mcp.machine.desc')}>
      <p className="text-small text-ink-300">
        {t('mcp.machine.decision')}: <span data-testid="kit-mcp-decision">{t(`mcp.machine.decision.${decision}` as Parameters<typeof t>[0])}</span>
      </p>
      {machine.version && <p className="text-small text-ink-300">{t('mcp.machine.version', { version: machine.version })}</p>}
      {machine.installed && machine.responds !== null && <p className="text-small text-ink-300">{t(machine.responds ? 'mcp.machine.responds' : 'mcp.machine.silent')}</p>}
      <p className="text-small text-ink-300">{t('mcp.machine.projects', { count: status.projects })}</p>
      <h4 className="text-small font-medium text-ink-100">{t('mcp.user.title')}</h4>
      <ul className="flex flex-col gap-1">
        {status.user.map((row) => (
          <StateRow key={row.harness} label={row.harness} state={row.state} />
        ))}
      </ul>
      {machine.decision !== 'accepted' && (
        <div>
          <Button type="button" size="small" variant="outline" disabled={!open || busy !== null} onClick={() => void mcp.install()}>
            {t('mcp.machine.install')}
          </Button>
        </div>
      )}
    </SectionBlock>
  );
}

export function KitMcpView() {
  const { t } = useT();
  const mcp = useKitMcp();
  if (!mcp.supported) return null;
  return (
    <CenterFrame title={t('mcp.title')}>
      <div className="flex max-w-3xl flex-col gap-3">
        <p className="text-small text-ink-300">{t('mcp.intro')}</p>
        {!mcp.open && <Notice tone="warning">{t('mcp.offline')}</Notice>}
        {mcp.error && (
          <Notice testId="kit-mcp-error" tone="error" role="alert">
            {mcp.error}
          </Notice>
        )}
        {mcp.status === null ? (
          <p className="text-small text-ink-400">{mcp.loadFailed ? t('mcp.loadFailed') : t('mcp.loading')}</p>
        ) : (
          <>
            <ProjectSection mcp={mcp} />
            <MachineSection mcp={mcp} />
          </>
        )}
        <div>
          <Button type="button" size="tiny" variant="transparent" color="gray" onClick={mcp.reload}>
            {t('mcp.reload')}
          </Button>
        </div>
      </div>
    </CenterFrame>
  );
}

export function KitMcpPrompt() {
  const { t } = useT();
  const mcp = useKitMcp();
  if (!mcp.supported || mcp.status === null || mcp.status.machine.decision !== null) return null;
  const disabled = !mcp.open || mcp.busy !== null;
  return (
    <section data-testid="kit-mcp-prompt" role="region" aria-label={t('mcp.prompt.label')} className="mx-4 mt-4 flex flex-col gap-2 rounded-xl border border-foreground/10 bg-ink-900 p-4">
      <p className="text-small text-ink-100">{t('mcp.prompt.question')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="small" variant="solid" disabled={disabled} onClick={() => void mcp.install()}>
          {t('mcp.prompt.install')}
        </Button>
        <Button type="button" size="small" variant="outline" disabled={disabled} onClick={() => void mcp.decline()}>
          {t('mcp.prompt.decline')}
        </Button>
      </div>
      {mcp.error && (
        <p role="alert" className="text-meta text-roseish">
          {mcp.error}
        </p>
      )}
    </section>
  );
}
