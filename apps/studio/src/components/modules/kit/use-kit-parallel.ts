'use client';

import { KitMergeDrivers, KitRegistryFormat, KitReservations, type KitReserveRequest } from '@sdd-studio/protocol';
import { useCallback, useEffect, useState } from 'react';
import { bridgeErrorText } from '@/lib/bridge/error-text';
import { useT } from '@/lib/i18n/i18n';
import { useReservations } from '@/lib/use-reservations';
import { useBridge } from '../../BridgeProvider';

export type ParallelAction = 'install' | 'format' | 'reserve' | 'release' | 'prune';

export interface KitParallel {
  supported: boolean;
  open: boolean;
  drivers: KitMergeDrivers | null;
  unformatted: string[] | null;
  reservations: ReturnType<typeof useReservations>['state'];
  busy: ParallelAction | null;
  error: string | null;
  installDrivers(): Promise<void>;
  formatRegistries(): Promise<void>;
  reserve(request: KitReserveRequest): Promise<boolean>;
  release(spec: string, app?: string): Promise<void>;
  prune(): Promise<void>;
  reload(): void;
}

export function useKitParallel(): KitParallel {
  const { t } = useT();
  const { client, connection } = useBridge();
  const supported = client.supports('kit-parallel');
  const open = connection?.status === 'open';
  const reservations = useReservations();
  const [drivers, setDrivers] = useState<KitMergeDrivers | null>(null);
  const [unformatted, setUnformatted] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<ParallelAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reloadHealth = useCallback(() => {
    if (!supported || !open) return;
    client.request({ cmd: 'kit.mergeDrivers.status' }).then(
      (raw) => {
        const parsed = KitMergeDrivers.safeParse(raw);
        if (parsed.success) setDrivers(parsed.data);
      },
      (e: unknown) => setError(bridgeErrorText(e, t)),
    );
    client.request({ cmd: 'kit.format.check' }).then(
      (raw) => {
        const parsed = KitRegistryFormat.safeParse(raw);
        if (parsed.success) setUnformatted(parsed.data.files);
      },
      (e: unknown) => setError(bridgeErrorText(e, t)),
    );
  }, [client, supported, open, t]);

  useEffect(reloadHealth, [reloadHealth]);

  const run = useCallback(
    async (action: ParallelAction, work: () => Promise<void>): Promise<boolean> => {
      setBusy(action);
      setError(null);
      try {
        await work();
        return true;
      } catch (e) {
        setError(bridgeErrorText(e, t));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [t],
  );

  const installDrivers = useCallback(async () => {
    await run('install', async () => {
      const parsed = KitMergeDrivers.safeParse(await client.request({ cmd: 'kit.mergeDrivers.install' }));
      if (parsed.success) setDrivers(parsed.data);
    });
  }, [client, run]);

  const formatRegistries = useCallback(async () => {
    await run('format', async () => {
      await client.request({ cmd: 'kit.format.apply' });
      const parsed = KitRegistryFormat.safeParse(await client.request({ cmd: 'kit.format.check' }));
      if (parsed.success) setUnformatted(parsed.data.files);
    });
  }, [client, run]);

  const applyReservations = useCallback(
    (raw: unknown) => {
      const parsed = KitReservations.safeParse(raw);
      if (parsed.success) reservations.apply(parsed.data);
    },
    [reservations],
  );

  const reserve = useCallback(
    (request: KitReserveRequest) => run('reserve', async () => applyReservations(await client.request({ cmd: 'kit.reservations.reserve', ...request }))),
    [client, run, applyReservations],
  );

  const release = useCallback(
    async (spec: string, app?: string) => {
      await run('release', async () => applyReservations(await client.request({ cmd: 'kit.reservations.release', spec, ...(app ? { app } : {}) })));
    },
    [client, run, applyReservations],
  );

  const prune = useCallback(async () => {
    await run('prune', async () => applyReservations(await client.request({ cmd: 'kit.reservations.prune' })));
  }, [client, run, applyReservations]);

  const reload = useCallback(() => {
    reservations.reload();
    reloadHealth();
  }, [reservations, reloadHealth]);

  return { supported, open, drivers, unformatted, reservations: reservations.state, busy, error, installDrivers, formatRegistries, reserve, release, prune, reload };
}
