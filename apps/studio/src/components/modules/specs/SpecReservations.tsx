'use client';

import type { KitReservations } from '@sdd-studio/protocol';
import { useT } from '@/lib/i18n/i18n';
import { reservationParts, reservationsOfSpec } from '@/lib/parallel-form';
import { useReservations } from '@/lib/use-reservations';
import { Chip } from '../../workspace/NavParts';
import { Muted, Section } from './SpecParts';

export function SpecReservations({ spec }: { spec: string }) {
  const { state } = useReservations();
  if (state.status === 'unsupported') return null;
  return <Reservations spec={spec} data={'data' in state ? state.data : null} />;
}

function Reservations({ spec, data }: { spec: string; data: KitReservations | null }) {
  const { t } = useT();
  const own = data === null ? [] : reservationsOfSpec(data.reservations, spec);
  return (
    <Section title={t('parallel.spec.reservations')} count={own.length}>
      {own.length === 0 ? (
        <Muted>{t('parallel.spec.none')}</Muted>
      ) : (
        own.map((reservation) => (
          <div key={`${reservation.app}:${reservation.worktree ?? ''}`} data-spec-reservation={reservation.app} className="flex flex-wrap items-center gap-1.5">
            {reservation.app && <span className="font-mono text-meta text-ink-400">{reservation.app}</span>}
            {reservationParts(reservation).map((part) => (
              <Chip key={part.kind} testId={`spec-reservation-${part.kind}`}>
                {t(`parallel.reservations.${part.kind}` as Parameters<typeof t>[0], { value: part.value })}
              </Chip>
            ))}
          </div>
        ))
      )}
    </Section>
  );
}
