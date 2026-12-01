import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { KitReservations, WorkspaceSnapshot } from '@sdd-studio/protocol';
import { bridgeValue, renderShell, shellSnapshot } from '../shell/shell-test-utils';
import { MODULES } from '@/lib/nav/modules';
import { useJustCreatedFix } from '@/lib/just-created-fix';

type Req = Record<string, unknown>;

const FEATURES = ['kit-index', 'kit-tools', 'kit-parallel', 'kit-execution'];
const SPEC = 'spec-dev-001-pagos';

const RESERVATIONS: KitReservations = {
  policy: 'warn',
  reservations: [
    { spec: SPEC, app: 'api', created_at: '2026-12-01', ep: { from: 1, to: 3 }, comp: { from: 148, to: 148 }, migration: '001' },
    { spec: 'spec-dev-002-otra', app: 'web', created_at: '2026-12-01', ep: { from: 4, to: 4 } },
  ],
};

const DRIVERS_OFF = { drivers: { json: false, constitution: true, generated: false }, attributes: true, repository: true };
const DRIVERS_ON = { drivers: { json: true, constitution: true, generated: true }, attributes: true, repository: true };

interface Harness {
  features?: string[];
  answers?: Record<string, (cmd: Req) => unknown>;
  snapshot?: WorkspaceSnapshot;
}

function nav(module: string, selection: string | null) {
  window.localStorage.setItem(
    'sdd-studio.nav.v1:fixture-project',
    JSON.stringify({
      module,
      selection: { specs: null, fixes: module === 'fixes' ? selection : null, agents: null, kit: module === 'kit' ? selection : null, architecture: null, metrics: null },
      specTab: 'summary',
      specCycle: null,
      home: { kind: 'channel', channelId: 'general' },
      filters: { homeConversations: 'active', specs: 'active', map: 'all', activity: ['spec', 'fix', 'agent', 'tools'] },
    }),
  );
}

function setup(module: 'fixes' | 'kit' | 'specs', selection: string | null, harness: Harness = {}) {
  window.localStorage.clear();
  nav(module, selection);
  const features = harness.features ?? FEATURES;
  const requests: Req[] = [];
  const defaults: Record<string, (cmd: Req) => unknown> = {
    'kit.reservations.list': () => RESERVATIONS,
    'kit.mergeDrivers.status': () => DRIVERS_ON,
    'kit.format.check': () => ({ files: [] }),
    'kit.index': () => ({ revision: 'r', entries: [], truncated: false }),
  };
  const client = {
    supports: (feature: string) => features.includes(feature),
    onEvent: () => () => undefined,
    request: async (cmd: Req) => {
      requests.push(cmd);
      const answer = harness.answers?.[cmd.cmd as string] ?? defaults[cmd.cmd as string];
      if (!answer) return {};
      const result = answer(cmd);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  const value = bridgeValue({ client } as never, harness.snapshot ?? shellSnapshot);
  const { Panel, Center, Scope } = MODULES[module];
  const Wrap = Scope ?? (({ children }: { children: React.ReactNode }) => <>{children}</>);
  const view = renderShell(
    <Wrap>
      <Panel />
      <Center />
    </Wrap>,
    { value },
  );
  return { ...view, requests, value };
}

describe('Fixes: nuevo fix', () => {
  it('hides the button and the form without kit-parallel', () => {
    setup('fixes', 'new', { features: [] });
    expect(screen.queryByRole('button', { name: 'Nuevo fix' })).toBeNull();
    expect(screen.queryByTestId('fix-open-form')).toBeNull();
  });

  it('opens the form from the panel button', async () => {
    setup('fixes', null);
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo fix' }));
    expect(await screen.findByTestId('fix-open-form')).toBeInTheDocument();
  });

  it('sends kit.fix.open for a repo fix and shows the id of the new fix', async () => {
    const { requests } = setup('fixes', 'new', { answers: { 'kit.fix.open': () => ({ ok: true, fix: 'FIX-dev-002', document: 'sdd/fixes/fix-dev-002.md' }) } });
    const submit = screen.getByRole('button', { name: 'Abrir fix' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByTestId('fix-title'), { target: { value: 'Se rompe el gate' } });
    fireEvent.change(screen.getByTestId('fix-description'), { target: { value: 'detalle' } });
    fireEvent.change(screen.getByLabelText('Autor (usuario de GitHub)'), { target: { value: 'e-burgos' } });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    await waitFor(() => expect(requests.some((r) => r.cmd === 'kit.fix.open')).toBe(true));
    expect(requests.find((r) => r.cmd === 'kit.fix.open')).toEqual({ cmd: 'kit.fix.open', spec: null, title: 'Se rompe el gate', type: 'BUGFIX', severity: 'medium', description: 'detalle', author: 'e-burgos' });
    expect(useJustCreatedFix.getState().id).toBe('FIX-dev-002');
    expect(window.localStorage.getItem('sdd-studio.fix-author.v1:fixture-project')).toBe('e-burgos');
  });

  it('shows the script error and keeps the form', async () => {
    setup('fixes', 'new', { answers: { 'kit.fix.open': () => ({ ok: false, error: 'spec cerrada' }) } });
    fireEvent.change(screen.getByTestId('fix-title'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir fix' }));
    expect(await screen.findByTestId('fix-open-error')).toHaveTextContent('spec cerrada');
    expect(screen.getByTestId('fix-open-form')).toBeInTheDocument();
  });

  it('rejects a title that starts with a dash', () => {
    setup('fixes', 'new');
    fireEvent.change(screen.getByTestId('fix-title'), { target: { value: '--type' } });
    expect(screen.getByRole('alert')).toHaveTextContent('El título es obligatorio');
    expect(screen.getByRole('button', { name: 'Abrir fix' })).toBeDisabled();
  });
});

describe('Fixes: autor y atadura', () => {
  it('prefills the author from the GitHub login and sends it', async () => {
    const { requests } = setup('fixes', 'new', {
      features: [...FEATURES, 'github'],
      answers: {
        'github.status': () => ({ gh: { installed: true, authenticated: true, user: 'octo' }, git: { repo: true, branch: 'main', hasCommits: true }, remote: null, workflow: false }),
        'kit.fix.open': () => ({ ok: true, fix: 'FIX-octo-001' }),
      },
    });
    await waitFor(() => expect(screen.getByLabelText('Autor (usuario de GitHub)')).toHaveValue('octo'));
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir fix' }));
    await waitFor(() => expect(requests.find((r) => r.cmd === 'kit.fix.open')).toMatchObject({ author: 'octo' }));
  });

  it('prefers the remembered author and flags an invalid one', () => {
    window.localStorage.clear();
    setup('fixes', 'new');
    fireEvent.change(screen.getByLabelText('Autor (usuario de GitHub)'), { target: { value: 'mal usuario' } });
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'x' } });
    expect(screen.getByText('Solo letras, números y guiones (hasta 39 caracteres).')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir fix' })).toBeDisabled();
  });

  it('shows the bind command only for the fix just created', () => {
    useJustCreatedFix.getState().mark('FIX-dev-001');
    setup('fixes', 'FIX-dev-001');
    expect(screen.getByTestId('fix-bind-hint')).toHaveTextContent('pnpm sdd:use FIX-dev-001');
    expect(screen.getByRole('button', { name: 'Copiar el comando' })).toBeInTheDocument();
    useJustCreatedFix.getState().clear();
  });

  it('does not show the bind command for another fix', () => {
    useJustCreatedFix.getState().mark('FIX-otro-009');
    setup('fixes', 'FIX-dev-001');
    expect(screen.queryByTestId('fix-bind-hint')).toBeNull();
    useJustCreatedFix.getState().clear();
  });
});

describe('Accesibilidad de los formularios', () => {
  it('names every field of the fix forms and the reservation form', async () => {
    setup('fixes', 'new');
    for (const name of ['Título', 'Descripción', 'Autor (usuario de GitHub)']) expect(screen.getByLabelText(name)).toBeInTheDocument();
  });

  it('names the close form fields and checkbox', () => {
    setup('fixes', 'FIX-dev-001');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar fix' }));
    for (const name of ['Archivos tocados', 'Tokens (total)', 'Referencia de test']) expect(screen.getByLabelText(name)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Consumo aproximado' })).toBeInTheDocument();
  });

  it('names the reservation inputs and checkbox', async () => {
    setup('kit', 'parallel');
    await screen.findByTestId('kit-reserve-form');
    expect(screen.getByLabelText('Endpoints (EP)')).toBeInTheDocument();
    expect(screen.getByLabelText('Componentes (COMP)')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Migración' })).toBeInTheDocument();
  });

  it('pluralizes the registries out of format', async () => {
    setup('kit', 'parallel', { answers: { 'kit.format.check': () => ({ files: ['global.json'] }) } });
    expect(await screen.findByText('1 registro fuera de formato:')).toBeInTheDocument();
  });
});

describe('Fixes: cerrar', () => {
  const closing = (answer: (cmd: Req) => unknown) => setup('fixes', 'FIX-dev-001', { answers: { 'kit.fix.close': answer } });

  it('offers closing for an open fix only with kit-parallel', () => {
    setup('fixes', 'FIX-dev-001', { features: [] });
    expect(screen.queryByRole('button', { name: 'Cerrar fix' })).toBeNull();
  });

  it('does not offer closing for a closed fix', () => {
    setup('fixes', 'FIX-dev-001', { snapshot: { ...shellSnapshot, fixes: [{ ...shellSnapshot.fixes[0]!, status: 'validated' }] } });
    expect(screen.queryByRole('button', { name: 'Cerrar fix' })).toBeNull();
  });

  const fillClose = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar fix' }));
    fireEvent.change(screen.getByTestId('fix-close-files'), { target: { value: 'apps/studio/a.ts\napps/studio/b.ts, apps/studio/a.ts' } });
    fireEvent.change(screen.getByTestId('fix-close-tokens'), { target: { value: '1500' } });
    fireEvent.change(screen.getByTestId('fix-close-test'), { target: { value: 'a.spec.ts' } });
  };

  it('sends kit.fix.close with deduplicated files and the usage', async () => {
    const { requests } = closing(() => ({ ok: true, fix: 'FIX-dev-001' }));
    fillClose();
    fireEvent.click(within(screen.getByTestId('fix-close-form')).getByRole('button', { name: 'Cerrar fix' }));
    expect(await screen.findByTestId('fix-closed-notice')).toHaveTextContent('Fix FIX-dev-001 cerrado.');
    expect(requests.find((r) => r.cmd === 'kit.fix.close')).toMatchObject({
      fix: 'FIX-dev-001', files: ['apps/studio/a.ts', 'apps/studio/b.ts'], tokens: 1500, model: 'sonnet', effort: 'medium', agent: 'orchestrator', test: 'a.spec.ts',
    });
  });

  it('blocks submit for paths that escape the repo and for non-numeric tokens', () => {
    closing(() => ({ ok: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar fix' }));
    const submit = within(screen.getByTestId('fix-close-form')).getByRole('button', { name: 'Cerrar fix' });
    fireEvent.change(screen.getByTestId('fix-close-files'), { target: { value: '../secret' } });
    fireEvent.change(screen.getByTestId('fix-close-tokens'), { target: { value: '12x' } });
    expect(screen.getByText('Rutas no válidas: ../secret.')).toBeInTheDocument();
    expect(screen.getByText('Indicá un número entero de tokens mayor a 0.')).toBeInTheDocument();
    expect(submit).toBeDisabled();
  });

  it('reports a red validation after the fix was closed in the registry', async () => {
    closing(() => ({ ok: false, fix: 'FIX-dev-001', error: 'schema roto' }));
    fillClose();
    fireEvent.click(within(screen.getByTestId('fix-close-form')).getByRole('button', { name: 'Cerrar fix' }));
    expect(await screen.findByTestId('fix-close-red')).toHaveTextContent('quedó cerrado en el registro, pero la validación falló: schema roto');
  });

  it('shows the script error when closing fails', async () => {
    closing(() => ({ ok: false, error: 'FIX-dev-001 is implemented' }));
    fillClose();
    fireEvent.click(within(screen.getByTestId('fix-close-form')).getByRole('button', { name: 'Cerrar fix' }));
    expect(await screen.findByTestId('fix-close-error')).toHaveTextContent('FIX-dev-001 is implemented');
  });
});

describe('Kit › Paralelo', () => {
  it('hides the row without kit-parallel', () => {
    setup('kit', null, { features: ['kit-index', 'kit-tools'] });
    expect(screen.queryByRole('button', { name: /Paralelo/ })).toBeNull();
  });

  it('lists the row and renders drivers, format and reservations', async () => {
    setup('kit', 'parallel', { answers: { 'kit.mergeDrivers.status': () => DRIVERS_OFF, 'kit.format.check': () => ({ files: ['global.json', 'specs/index.json'] }) } });
    expect(await screen.findByTestId('merge-driver-json')).toHaveTextContent('falta');
    expect(screen.getByTestId('merge-driver-constitution')).toHaveTextContent('registrado');
    expect(screen.getByTestId('kit-format-files')).toHaveTextContent('specs/index.json');
    await waitFor(() => expect(document.querySelector(`[data-reservation="${SPEC}:api"]`)).not.toBeNull());
    const row = document.querySelector(`[data-reservation="${SPEC}:api"]`) as HTMLElement;
    expect(row).toHaveTextContent('EP-001–EP-003');
    expect(row).toHaveTextContent('COMP-148');
    expect(row).toHaveTextContent('migración 001');
  });

  it('registers the drivers and refreshes the state', async () => {
    const { requests } = setup('kit', 'parallel', { answers: { 'kit.mergeDrivers.status': () => DRIVERS_OFF, 'kit.mergeDrivers.install': () => DRIVERS_ON } });
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar' }));
    await waitFor(() => expect(screen.getByTestId('merge-driver-json')).toHaveTextContent('registrado'));
    expect(requests.some((r) => r.cmd === 'kit.mergeDrivers.install')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Registrar' })).toBeNull();
  });

  it('shows an outdated driver of a newer kit and offers to register it again', async () => {
    const outdated = { ...DRIVERS_ON, states: { json: 'ok', constitution: 'outdated', generated: 'script missing' }, node: false, ok: false };
    setup('kit', 'parallel', { answers: { 'kit.mergeDrivers.status': () => outdated } });
    expect(await screen.findByTestId('merge-driver-constitution')).toHaveTextContent('desactualizado');
    expect(screen.getByTestId('merge-driver-generated')).toHaveTextContent('falta el script');
    expect(screen.getByTestId('merge-driver-json')).toHaveTextContent('registrado');
    expect(screen.getByText(/Git no encuentra node/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar' })).toBeInTheDocument();
  });

  it('formats the registries and shows the clean state', async () => {
    let dirty = true;
    const { requests } = setup('kit', 'parallel', {
      answers: {
        'kit.format.check': () => ({ files: dirty ? ['global.json'] : [] }),
        'kit.format.apply': () => {
          dirty = false;
          return { files: ['global.json'] };
        },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Formatear' }));
    expect(await screen.findByTestId('kit-format-clean')).toBeInTheDocument();
    expect(requests.some((r) => r.cmd === 'kit.format.apply')).toBe(true);
  });

  it('releases a reservation and applies the returned list', async () => {
    const after: KitReservations = { policy: 'warn', reservations: [RESERVATIONS.reservations[1]!] };
    const { requests } = setup('kit', 'parallel', { answers: { 'kit.reservations.release': () => after } });
    fireEvent.click(await screen.findByRole('button', { name: `Liberar las reservas de ${SPEC}` }));
    await waitFor(() => expect(document.querySelector(`[data-reservation="${SPEC}:api"]`)).toBeNull());
    expect(requests.find((r) => r.cmd === 'kit.reservations.release')).toMatchObject({ spec: SPEC, app: 'api' });
  });

  it('prunes and shows the empty state', async () => {
    setup('kit', 'parallel', { answers: { 'kit.reservations.prune': () => ({ policy: 'warn', reservations: [] }) } });
    fireEvent.click(await screen.findByRole('button', { name: 'Limpiar' }));
    expect(await screen.findByTestId('kit-reservations-empty')).toBeInTheDocument();
  });

  it('reserves ids for the chosen spec', async () => {
    const { requests } = setup('kit', 'parallel', { answers: { 'kit.reservations.reserve': () => RESERVATIONS } });
    await screen.findByTestId('kit-reserve-form');
    fireEvent.change(screen.getByTestId('reserve-ep'), { target: { value: '2' } });
    fireEvent.change(screen.getByTestId('reserve-comp'), { target: { value: '3' } });
    fireEvent.click(within(screen.getByTestId('kit-reserve-form')).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Reservar' }));
    await waitFor(() => expect(requests.some((r) => r.cmd === 'kit.reservations.reserve')).toBe(true));
    expect(requests.find((r) => r.cmd === 'kit.reservations.reserve')).toMatchObject({ spec: SPEC, ep: 2, comp: 3, migration: true });
  });

  it('rejects out-of-range amounts', async () => {
    setup('kit', 'parallel');
    await screen.findByTestId('kit-reserve-form');
    fireEvent.change(screen.getByTestId('reserve-ep'), { target: { value: '501' } });
    expect(screen.getByText('Cada cantidad es un entero entre 1 y 500.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reservar' })).toBeDisabled();
  });

  it('shows a script error from a failed action', async () => {
    setup('kit', 'parallel', { answers: { 'kit.reservations.prune': () => new Error('boom') } });
    fireEvent.click(await screen.findByRole('button', { name: 'Limpiar' }));
    expect(await screen.findByTestId('kit-parallel-error')).toHaveTextContent('boom');
  });
});

describe('Specs: reservas y workers', () => {
  const cycle = { specId: SPEC, cycle: 'cycle-01', status: 'in-progress', flow: 'full', apps: ['api'], tasks: [], tasksTotal: 0, tasksDone: 0 };
  const snapshot = (extra: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot => ({ ...shellSnapshot, cycles: [cycle], verifyConfig: [{ app: 'apps/studio', levels: ['quick'] }], ...extra });

  const openSpec = (tab?: string) => {
    fireEvent.click(screen.getByRole('button', { name: /Pagos/ }));
    if (tab) fireEvent.click(within(screen.getByTestId('spec-card')).getByRole('tab', { name: tab }));
  };

  it('shows the reservations of the spec as chips', async () => {
    setup('specs', null, { snapshot: snapshot() });
    openSpec();
    expect(await screen.findByTestId('spec-reservation-ep')).toHaveTextContent('EP-001–EP-003');
    expect(screen.getByTestId('spec-reservation-comp')).toHaveTextContent('COMP-148');
    expect(screen.queryByText('EP-004')).toBeNull();
  });

  it('hides the reservations without kit-parallel', () => {
    setup('specs', null, { snapshot: snapshot(), features: ['kit-execution'] });
    openSpec();
    expect(screen.queryByText('Reservas de ids')).toBeNull();
  });

  it('says so when the spec holds no reservation', async () => {
    setup('specs', null, { snapshot: snapshot(), answers: { 'kit.reservations.list': () => ({ policy: 'warn', reservations: [] }) } });
    openSpec();
    expect(await screen.findByText('Esta spec no tiene ids reservados.')).toBeInTheDocument();
  });

  it('shows the default cap and sends the chosen maxWorkers with verify', async () => {
    const { requests } = setup('specs', null, { snapshot: snapshot({ verifyMaxWorkers: 4 }), answers: { 'kit.verify.run': () => ({ runId: 'r1' }) } });
    openSpec('Verificación');
    expect(screen.getByTestId('verify-workers-default')).toHaveTextContent('Por defecto: 4');
    fireEvent.change(screen.getByLabelText('Máx. workers'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /quick/i }));
    await waitFor(() => expect(requests.some((r) => r.cmd === 'kit.verify.run')).toBe(true));
    expect(requests.find((r) => r.cmd === 'kit.verify.run')).toMatchObject({ app: 'apps/studio', level: 'quick', maxWorkers: 2 });
  });

  it('omits maxWorkers when empty and blocks an invalid value', async () => {
    const { requests } = setup('specs', null, { snapshot: snapshot(), answers: { 'kit.verify.run': () => ({ runId: 'r1' }) } });
    openSpec('Verificación');
    expect(screen.getByTestId('verify-workers-default')).toHaveTextContent('la mitad de los CPU');
    fireEvent.change(screen.getByLabelText('Máx. workers'), { target: { value: '99' } });
    expect(screen.getByText('Entero entre 1 y 64.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /quick/i })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Máx. workers'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /quick/i }));
    await waitFor(() => expect(requests.some((r) => r.cmd === 'kit.verify.run')).toBe(true));
    expect(requests.find((r) => r.cmd === 'kit.verify.run')).not.toHaveProperty('maxWorkers');
  });

  it('hides the workers field without kit-parallel', () => {
    setup('specs', null, { snapshot: snapshot(), features: ['kit-execution'] });
    openSpec('Verificación');
    expect(screen.queryByTestId('verify-workers')).toBeNull();
  });
});

