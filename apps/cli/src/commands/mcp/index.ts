import { defineCommand } from 'citty';
import { findSetupScript, runMcpSetup } from '../../utils/mcp-machine.js';

const CWD_ARG = {
  cwd: {
    type: 'string',
    description: 'Folder to look for a repo with the kit in (defaults to the current directory)',
  },
} as const;

function run(args: string[], cwd: string | undefined, machineOnlyOutsideRepo = false): void {
  const target = findSetupScript(cwd ?? process.cwd());
  const extra = machineOnlyOutsideRepo && !target.inRepo ? ['--machine'] : [];
  const { status } = runMcpSetup(target, [...args, ...extra]);
  if (status !== 0) process.exitCode = status;
}

export const mcpInstallCommand = defineCommand({
  meta: {
    name: 'install',
    description: 'Install the sdd MCP server on this machine and register it in the agents that are here',
  },
  args: CWD_ARG,
  run({ args }) {
    run(['--install'], args.cwd);
  },
});

export const mcpStatusCommand = defineCommand({
  meta: {
    name: 'status',
    description: 'Show the machine install, the user-level registration per agent and whether the server answers',
  },
  args: {
    ...CWD_ARG,
    json: { type: 'boolean', description: 'Structured output', default: false },
  },
  run({ args }) {
    run(['--status', ...(args.json ? ['--json'] : [])], args.cwd, true);
  },
});

export const mcpUninstallCommand = defineCommand({
  meta: {
    name: 'uninstall',
    description: 'Remove the user-level registration and the copied server from this machine',
  },
  args: CWD_ARG,
  run({ args }) {
    run(['--uninstall'], args.cwd);
  },
});

export const mcpCommand = defineCommand({
  meta: {
    name: 'mcp',
    description: 'Install and check the sdd MCP server of the kit on this machine (install, status, uninstall)',
  },
  subCommands: {
    install: mcpInstallCommand,
    status: mcpStatusCommand,
    uninstall: mcpUninstallCommand,
  },
});
