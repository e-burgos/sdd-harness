'use client';

import { KitMcpStatus } from '@sdd-studio/protocol';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { bridgeErrorText } from '@/lib/bridge/error-text';
import { useT } from '@/lib/i18n/i18n';
import { useBridge } from '../../BridgeProvider';

export type KitMcpAction = 'enable' | 'project' | 'repair' | 'install' | 'decline';

export interface KitMcp {
  supported: boolean;
  open: boolean;
  status: KitMcpStatus | null;
  loadFailed: boolean;
  busy: KitMcpAction | null;
  error: string | null;
  setEnabled(enabled: boolean): Promise<void>;
  registerProject(): Promise<void>;
  repair(): Promise<void>;
  install(): Promise<void>;
  decline(): Promise<void>;
  reload(): void;
}

const NOT_MOUNTED: KitMcp = {
  supported: false,
  open: false,
  status: null,
  loadFailed: false,
  busy: null,
  error: null,
  setEnabled: async () => undefined,
  registerProject: async () => undefined,
  repair: async () => undefined,
  install: async () => undefined,
  decline: async () => undefined,
  reload: () => undefined,
};

const KitMcpContext = createContext<KitMcp | null>(null);

export function KitMcpProvider({ children }: { children: ReactNode }) {
  const { t } = useT();
  const { client, connection } = useBridge();
  const supported = client.supports('kit-mcp');
  const open = connection?.status === 'open';
  const [status, setStatus] = useState<KitMcpStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<KitMcpAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(() => {
    if (!supported || !open) return;
    const run = ++latest.current;
    client.request({ cmd: 'kit.mcp.status' }).then(
      (raw) => {
        if (run !== latest.current) return;
        const parsed = KitMcpStatus.safeParse(raw);
        if (parsed.success) setStatus(parsed.data);
        setLoadFailed(!parsed.success);
      },
      () => {
        if (run === latest.current) setLoadFailed(true);
      },
    );
  }, [client, supported, open]);

  useEffect(() => {
    reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);

  const act = useCallback(
    async (action: KitMcpAction, command: Parameters<typeof client.request>[0]) => {
      setBusy(action);
      setError(null);
      try {
        const parsed = KitMcpStatus.safeParse(await client.request(command));
        if (parsed.success) {
          latest.current += 1;
          setStatus(parsed.data);
          setLoadFailed(false);
        }
      } catch (e) {
        setError(bridgeErrorText(e, t));
      } finally {
        setBusy(null);
      }
    },
    [client, t],
  );

  const value = useMemo<KitMcp>(
    () => ({
      supported,
      open,
      status,
      loadFailed,
      busy,
      error,
      setEnabled: (enabled) => act('enable', { cmd: 'kit.mcp.enable', enabled }),
      registerProject: () => act('project', { cmd: 'kit.mcp.project' }),
      repair: () => act('repair', { cmd: 'kit.mcp.repair' }),
      install: () => act('install', { cmd: 'kit.mcp.install' }),
      decline: () => act('decline', { cmd: 'kit.mcp.decline' }),
      reload,
    }),
    [supported, open, status, loadFailed, busy, error, act, reload],
  );
  return <KitMcpContext.Provider value={value}>{children}</KitMcpContext.Provider>;
}

export const useKitMcp = (): KitMcp => useContext(KitMcpContext) ?? NOT_MOUNTED;
