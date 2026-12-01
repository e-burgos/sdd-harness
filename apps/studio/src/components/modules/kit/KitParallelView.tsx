'use client';

import { Badge, Button, Checkbox, Input } from '@e-burgos/tucu-ui';
import { useMemo, useState, type ReactNode } from 'react';
import type { KitMergeDrivers, KitReservation, MergeDriverState } from '@sdd-studio/protocol';
import { useT } from '@/lib/i18n/i18n';
import { reservationParts } from '@/lib/parallel-form';
import { useStudio } from '../../BridgeProvider';
import { HelpSelect } from '../../HelpSelect';
import { CenterFrame, Notice } from './KitParts';
import { useKitParallel, type KitParallel } from './use-kit-parallel';

const CLOSED_SPEC_STATUSES = new Set(['completed', 'cancelled']);

function SectionBlock({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section data-testid={id} aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-xl border border-foreground/10 bg-ink-900 p-4">
      <div>
        <h3 id={`${id}-title`} className="text-copy font-medium text-ink-100">
          {title}
        </h3>
        <p className="text-small text-ink-300">{description}</p>
      </div>
      {children}
    </section>
  );
}

type DriverKind = 'json' | 'constitution' | 'generated';
type DriverBadge = { id: DriverKind | 'attributes'; ok: boolean; label: 'ok' | 'missing' | 'outdated' | 'scriptMissing' };

const DRIVER_KINDS: DriverKind[] = ['json', 'constitution', 'generated'];
const STATE_LABEL: Record<MergeDriverState, DriverBadge['label']> = { ok: 'ok', outdated: 'outdated', 'script missing': 'scriptMissing', missing: 'missing' };

function driverBadge(drivers: KitMergeDrivers, id: DriverKind): DriverBadge {
  const state = drivers.states?.[id];
  if (state) return { id, ok: state === 'ok', label: STATE_LABEL[state] };
  return { id, ok: drivers.drivers[id], label: drivers.drivers[id] ? 'ok' : 'missing' };
}

function driverBadges(drivers: KitMergeDrivers): DriverBadge[] {
  return [...DRIVER_KINDS.map((id) => driverBadge(drivers, id)), { id: 'attributes', ok: drivers.attributes, label: drivers.attributes ? 'ok' : 'missing' }];
}

function DriversSection({ parallel }: { parallel: KitParallel }) {
  const { t } = useT();
  const { drivers, busy, open } = parallel;
  const items = drivers ? driverBadges(drivers) : [];
  const complete = drivers !== null && items.every((item) => item.ok);
  return (
    <SectionBlock id="kit-merge-drivers" title={t('parallel.drivers.title')} description={t('parallel.drivers.desc')}>
      {drivers === null ? (
        <p className="text-small text-ink-400">{t('parallel.loading')}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {items.map((item) => (
            <Badge key={item.id} variant="soft" size="micro" shape="pill" tone={item.ok ? 'success' : 'warning'} data-testid={`merge-driver-${item.id}`} className="px-2 py-0.5 font-mono text-micro">
              {t(`parallel.drivers.${item.id}` as Parameters<typeof t>[0])} · {t(`parallel.drivers.${item.label}` as Parameters<typeof t>[0])}
            </Badge>
          ))}
        </div>
      )}
      {drivers !== null && !drivers.repository && <p className="text-small text-amberish">{t('parallel.drivers.noRepository')}</p>}
      {drivers?.node === false && <p className="text-small text-amberish">{t('parallel.drivers.noNode')}</p>}
      {drivers !== null && !complete && drivers.repository && (
        <div>
          <Button type="button" size="small" variant="outline" disabled={!open || busy !== null} onClick={() => void parallel.installDrivers()}>
            {t('parallel.drivers.install')}
          </Button>
        </div>
      )}
    </SectionBlock>
  );
}

function FormatSection({ parallel }: { parallel: KitParallel }) {
  const { t } = useT();
  const { unformatted, busy, open } = parallel;
  return (
    <SectionBlock id="kit-format" title={t('parallel.format.title')} description={t('parallel.format.desc')}>
      {unformatted === null ? (
        <p className="text-small text-ink-400">{t('parallel.loading')}</p>
      ) : unformatted.length === 0 ? (
        <p data-testid="kit-format-clean" className="text-small text-ink-300">
          {t('parallel.format.clean')}
        </p>
      ) : (
        <>
          <p className="text-small text-amberish">{t(unformatted.length === 1 ? 'parallel.format.dirty.one' : 'parallel.format.dirty.other', { count: unformatted.length })}</p>
          <ul data-testid="kit-format-files" className="flex flex-col gap-px font-mono text-small text-ink-300">
            {unformatted.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
          <div>
            <Button type="button" size="small" variant="outline" disabled={!open || busy !== null} onClick={() => void parallel.formatRegistries()}>
              {t('parallel.format.apply')}
            </Button>
          </div>
        </>
      )}
    </SectionBlock>
  );
}

function ReservationRow({ reservation, busy, onRelease }: { reservation: KitReservation; busy: boolean; onRelease: () => void }) {
  const { t } = useT();
  const parts = reservationParts(reservation);
  return (
    <li data-reservation={`${reservation.spec}:${reservation.app}`} className="flex min-h-7 flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-mono text-copy text-ink-100" title={reservation.spec}>
        {reservation.spec}
      </span>
      {reservation.app && <span className="font-mono text-meta text-ink-400">{reservation.app}</span>}
      {parts.map((part) => (
        <Badge key={part.kind} variant="soft" size="micro" shape="pill" tone="neutral" className="px-2 py-0.5 font-mono text-micro">
          {t(`parallel.reservations.${part.kind}` as Parameters<typeof t>[0], { value: part.value })}
        </Badge>
      ))}
      <Button type="button" size="tiny" variant="transparent" color="gray" disabled={busy} aria-label={t('parallel.reservations.releaseLabel', { spec: reservation.spec })} onClick={onRelease}>
        {t('parallel.reservations.release')}
      </Button>
    </li>
  );
}

function ReserveForm({ parallel }: { parallel: KitParallel }) {
  const { t } = useT();
  const specs = useStudio((s) => s.snapshot?.specs ?? []);
  const options = useMemo(() => specs.filter((spec) => !CLOSED_SPEC_STATUSES.has(spec.status)).map((spec) => ({ value: spec.id, label: spec.id })), [specs]);
  const [spec, setSpec] = useState('');
  const [ep, setEp] = useState('');
  const [comp, setComp] = useState('');
  const [migration, setMigration] = useState(false);
  const chosen = spec || options[0]?.value || '';
  const count = (text: string): number | null | 'invalid' => {
    if (text.trim() === '') return null;
    const value = Number(text);
    return Number.isInteger(value) && value >= 1 && value <= 500 ? value : 'invalid';
  };
  const epCount = count(ep);
  const compCount = count(comp);
  const invalid = epCount === 'invalid' || compCount === 'invalid';
  const empty = epCount === null && compCount === null && !migration;
  const submit = async () => {
    if (invalid || empty || chosen === '') return;
    const ok = await parallel.reserve({ spec: chosen, ...(typeof epCount === 'number' ? { ep: epCount } : {}), ...(typeof compCount === 'number' ? { comp: compCount } : {}), ...(migration ? { migration: true } : {}) });
    if (ok) {
      setEp('');
      setComp('');
      setMigration(false);
    }
  };
  return (
    <form
      data-testid="kit-reserve-form"
      className="flex flex-col gap-2 border-t border-foreground/10 pt-3 text-small"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-wrap items-center gap-2 text-ink-300">
        <span>{t('parallel.reservations.spec')}</span>
        <HelpSelect label={t('parallel.reservations.spec')} help={t('parallel.reservations.specHelp')} value={chosen} options={options} onChange={setSpec} disabled={options.length === 0 || parallel.busy !== null} className="max-w-[22rem]" />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-40 flex-col gap-1 whitespace-nowrap text-ink-300">
          {t('parallel.reservations.epField')}
          <Input data-testid="reserve-ep" aria-label={t('parallel.reservations.epField')} value={ep} inputMode="numeric" onChange={(event) => setEp(event.target.value)} inputClassName="h-auto sm:h-auto rounded-md px-2 py-1 text-ui" />
        </label>
        <label className="flex w-40 flex-col gap-1 whitespace-nowrap text-ink-300">
          {t('parallel.reservations.compField')}
          <Input data-testid="reserve-comp" aria-label={t('parallel.reservations.compField')} value={comp} inputMode="numeric" onChange={(event) => setComp(event.target.value)} inputClassName="h-auto sm:h-auto rounded-md px-2 py-1 text-ui" />
        </label>
        <Checkbox size="sm" aria-label={t('parallel.reservations.migrationField')} checked={migration} onChange={(event) => setMigration(event.target.checked)} label={t('parallel.reservations.migrationField')} labelClassName="text-meta text-ink-300" />
      </div>
      {invalid && (
        <p role="alert" className="text-meta text-roseish">
          {t('parallel.reservations.invalid')}
        </p>
      )}
      <div>
        <Button type="submit" size="tiny" variant="outline" disabled={!parallel.open || parallel.busy !== null || invalid || empty || chosen === ''}>
          {t('parallel.reservations.reserve')}
        </Button>
      </div>
    </form>
  );
}

function ReservationsSection({ parallel }: { parallel: KitParallel }) {
  const { t } = useT();
  const { reservations, busy, open } = parallel;
  const data = 'data' in reservations ? reservations.data : null;
  return (
    <SectionBlock id="kit-reservations" title={t('parallel.reservations.title')} description={t('parallel.reservations.desc')}>
      {data === null ? (
        <p className="text-small text-ink-400">{reservations.status === 'error' ? t('parallel.reservations.loadFailed') : t('parallel.loading')}</p>
      ) : (
        <>
          <p className="text-meta text-ink-400">{t('parallel.reservations.policy', { policy: data.policy })}</p>
          {data.reservations.length === 0 ? (
            <p data-testid="kit-reservations-empty" className="text-small text-ink-300">
              {t('parallel.reservations.empty')}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {data.reservations.map((reservation) => (
                <ReservationRow key={`${reservation.spec}:${reservation.app}:${reservation.worktree ?? ''}`} reservation={reservation} busy={!open || busy !== null} onRelease={() => void parallel.release(reservation.spec, reservation.app || undefined)} />
              ))}
            </ul>
          )}
          <div>
            <Button type="button" size="tiny" variant="transparent" color="gray" disabled={!open || busy !== null} onClick={() => void parallel.prune()}>
              {t('parallel.reservations.prune')}
            </Button>
          </div>
        </>
      )}
      <ReserveForm parallel={parallel} />
    </SectionBlock>
  );
}

export function KitParallelView() {
  const { t } = useT();
  const parallel = useKitParallel();
  if (!parallel.supported) return null;
  return (
    <CenterFrame title={t('parallel.title')}>
      <div className="flex max-w-3xl flex-col gap-3">
        <p className="text-small text-ink-300">{t('parallel.intro')}</p>
        {!parallel.open && <Notice tone="warning">{t('parallel.offline')}</Notice>}
        {parallel.error && (
          <Notice testId="kit-parallel-error" tone="error" role="alert">
            {parallel.error}
          </Notice>
        )}
        <DriversSection parallel={parallel} />
        <FormatSection parallel={parallel} />
        <ReservationsSection parallel={parallel} />
        <div>
          <Button type="button" size="tiny" variant="transparent" color="gray" onClick={parallel.reload}>
            {t('parallel.reload')}
          </Button>
        </div>
      </div>
    </CenterFrame>
  );
}
