import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { KitMcpStatus, WorkspaceSnapshot } from '@sdd-studio/protocol';
import { bridgeValue, renderShell, shellSnapshot } from '../../shell/shell-test-utils';
import { MODULES } from '@/lib/nav/modules';

type Req = Record<string, unknown>;

const FEATURES = ['kit-index', 'kit-tools', 'kit-mcp'];

const STATUS: KitMcpStatus = {
  enabled: true,
  project: [
    { file: '.mcp.json', state: 'registered' },
    { file: '.vscode/mcp.json', state: 'missing' },
  ],
  server: { ok: true, version: '0.25.1', tools: 23 },
  machine: { decision: null, installed: false, responds: null },
  user: [
    { harness: 'claude', state: 'missing' },
    { harness: 'gemini', state: 'absent' },
  ],
  projects: 0,
};

const decided = (decision: 'accepted' | 'declined'): KitMcpStatus => ({ ...STATUS, machine: { decision, installed: decision === 'accepted', responds: decision === 'accepted' ? true : null, version: '0.25.1' } });

interface Harness {
  features?: string[];
  answers?: Record<string, (cmd: Req) => unknown>;
  snapshot?: WorkspaceSnapshot;
}

function setup(selection: string | null, harness: Harness = {}) {
  window.localStorage.clear();
  window.localStorage.setItem(
    'sdd-studio.nav.v1:fixture-project',
    JSON.stringify({
      module: 'kit',
      selection: { specs: null, fixes: null, agents: null, kit: selection, architecture: null, metrics: null },
      specTab: 'summary',
      specCycle: null,
      home: { kind: 'channel', channelId: 'general' },
      filters: { homeConversations: 'active', specs: 'active', map: 'all', activity: ['spec', 'fix', 'agent', 'tools'] },
    }),
  );
  const features = harness.features ?? FEATURES;
  const requests: Req[] = [];
  const defaults: Record<string, (cmd: Req) => unknown> = {
    'kit.mcp.status': () => STATUS,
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
  const { Panel, Center, Scope } = MODULES.kit;
  const Wrap = Scope ?? (({ children }: { children: React.ReactNode }) => <>{children}</>);
  const view = renderShell(
    <Wrap>
      <Panel />
      <Center />
    </Wrap>,
    { value },
  );
  return { ...view, requests };
}

describe('Kit › MCP sdd', () => {
  it('hides the row, the view and the question without kit-mcp', () => {
    const { requests } = setup('mcp', { features: ['kit-index', 'kit-tools'] });
    expect(screen.queryByRole('button', { name: /MCP sdd/ })).toBeNull();
    expect(screen.queryByTestId('kit-mcp-project')).toBeNull();
    expect(screen.queryByTestId('kit-mcp-prompt')).toBeNull();
    expect(requests.some((r) => String(r.cmd).startsWith('kit.mcp'))).toBe(false);
  });

  it('lists the row and renders the project, server and user registration', async () => {
    setup('mcp', { answers: { 'kit.mcp.status': () => decided('accepted') } });
    expect(await screen.findByTestId('kit-mcp-project')).toHaveTextContent('.mcp.json');
    expect(screen.getByTestId('kit-mcp-project')).toHaveTextContent('.vscode/mcp.json');
    expect(screen.getByTestId('kit-mcp-server')).toHaveTextContent('v0.25.1 · 23 tools');
    expect(screen.getByTestId('kit-mcp-decision')).toHaveTextContent('instalado');
    expect(screen.getByTestId('kit-mcp-machine')).toHaveTextContent('gemini');
    expect(screen.getByRole('switch', { name: 'Servidor MCP sdd en el proyecto' })).toBeChecked();
    expect(screen.getAllByRole('button', { name: /MCP sdd/ }).length).toBeGreaterThan(0);
  });

  it('sends the project actions and shows the answered status', async () => {
    const { requests } = setup('mcp', { answers: { 'kit.mcp.status': () => decided('accepted'), 'kit.mcp.repair': () => ({ ...decided('accepted'), projects: 3 }) } });
    await screen.findByTestId('kit-mcp-project');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar en el proyecto' }));
    await waitFor(() => expect(requests.some((r) => r.cmd === 'kit.mcp.project')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Reparar' }));
    await waitFor(() => expect(screen.getByTestId('kit-mcp-machine')).toHaveTextContent('Proyectos conocidos: 3'));
  });

  it('turns the switch off through kit.mcp.enable', async () => {
    const { requests } = setup('mcp', { answers: { 'kit.mcp.enable': () => ({ ...decided('accepted'), enabled: false }) } });
    await screen.findByTestId('kit-mcp-project');
    fireEvent.click(screen.getByRole('switch', { name: 'Servidor MCP sdd en el proyecto' }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({ cmd: 'kit.mcp.enable', enabled: false })));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Servidor MCP sdd en el proyecto' })).not.toBeChecked());
  });

  it('shows the script error when an action fails', async () => {
    setup('mcp', { answers: { 'kit.mcp.repair': () => new Error('boom') } });
    await screen.findByTestId('kit-mcp-project');
    fireEvent.click(screen.getByRole('button', { name: 'Reparar' }));
    expect(await screen.findByTestId('kit-mcp-error')).toHaveTextContent('boom');
  });
});

describe('Kit › pregunta de máquina', () => {
  it('asks once with a null decision and installs on Instalar', async () => {
    const { requests } = setup(null, { answers: { 'kit.mcp.install': () => decided('accepted') } });
    const prompt = await screen.findByTestId('kit-mcp-prompt');
    expect(prompt).toHaveTextContent('¿Instalar el MCP sdd en esta máquina?');
    fireEvent.click(within(prompt).getByRole('button', { name: 'Instalar' }));
    await waitFor(() => expect(screen.queryByTestId('kit-mcp-prompt')).toBeNull());
    expect(requests.filter((r) => r.cmd === 'kit.mcp.install')).toHaveLength(1);
  });

  it('records Ahora no with the decline command and never asks again', async () => {
    const { requests, unmount } = setup(null, { answers: { 'kit.mcp.decline': () => decided('declined') } });
    fireEvent.click(within(await screen.findByTestId('kit-mcp-prompt')).getByRole('button', { name: 'Ahora no' }));
    await waitFor(() => expect(screen.queryByTestId('kit-mcp-prompt')).toBeNull());
    expect(requests.filter((r) => r.cmd === 'kit.mcp.decline')).toHaveLength(1);
    unmount();
    setup(null, { answers: { 'kit.mcp.status': () => decided('declined') } });
    await waitFor(() => expect(screen.queryByTestId('kit-mcp-prompt')).toBeNull());
  });

  it('does not ask when the machine already has a decision or the feature is missing', async () => {
    setup(null, { answers: { 'kit.mcp.status': () => decided('accepted') } });
    await waitFor(() => expect(screen.getByRole('button', { name: /MCP sdd/ })).toBeInTheDocument());
    expect(screen.queryByTestId('kit-mcp-prompt')).toBeNull();
  });

  it('is hidden without kit-mcp', async () => {
    setup(null, { features: ['kit-index', 'kit-tools'] });
    expect(screen.queryByTestId('kit-mcp-prompt')).toBeNull();
  });
});
