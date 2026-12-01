'use client';

import { KitReservations } from '@sdd-studio/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBridge } from '@/components/BridgeProvider';
import { useBridgeFeatures } from './use-bridge-features';

export type ReservationsState =
  | { status: 'unsupported' }
  | { status: 'loading'; data: KitReservations | null }
  | { status: 'ready'; data: KitReservations }
  | { status: 'error'; data: KitReservations | null; message: string };

export interface ReservationsApi {
  state: ReservationsState;
  reload(): void;
  apply(data: KitReservations): void;
}

export function useReservations(): ReservationsApi {
  const { client, connection } = useBridge();
  const { supports } = useBridgeFeatures();
  const supported = supports('kit-parallel');
  const open = connection?.status === 'open';
  const [state, setState] = useState<ReservationsState>(supported ? { status: 'loading', data: null } : { status: 'unsupported' });
  const latest = useRef(0);

  const reload = useCallback(() => {
    if (!supported || !open) return;
    const run = ++latest.current;
    setState((current) => ({ status: 'loading', data: 'data' in current ? current.data : null }));
    client.request({ cmd: 'kit.reservations.list' }).then(
      (raw) => {
        if (run !== latest.current) return;
        const parsed = KitReservations.safeParse(raw);
        setState((current) => (parsed.success ? { status: 'ready', data: parsed.data } : { status: 'error', data: 'data' in current ? current.data : null, message: '' }));
      },
      (error: unknown) => {
        if (run !== latest.current) return;
        setState((current) => ({ status: 'error', data: 'data' in current ? current.data : null, message: error instanceof Error ? error.message : String(error) }));
      },
    );
  }, [client, supported, open]);

  useEffect(() => {
    reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);

  const apply = useCallback((data: KitReservations) => {
    latest.current += 1;
    setState({ status: 'ready', data });
  }, []);

  return { state: supported ? state : { status: 'unsupported' }, reload, apply };
}
