import { defineCommand } from 'citty';
import { configureSddCommand } from './sdd.js';
import { configureMcpCommand } from './mcp.js';
import { configureMemoryCommand } from './memory.js';
import { configureDockerCommand } from './docker.js';
import { configureMergeDriversCommand } from './merge-drivers.js';

export const configureCommand = defineCommand({
  meta: {
    name: 'configure',
    description: 'Configure workspace features (SDD, MCP, memory, Docker, merge drivers)',
  },
  subCommands: {
    sdd: configureSddCommand,
    mcp: configureMcpCommand,
    memory: configureMemoryCommand,
    docker: configureDockerCommand,
    'merge-drivers': configureMergeDriversCommand,
  },
});
