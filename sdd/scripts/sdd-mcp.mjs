#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjectResolver } from './lib/mcp-projects.mjs';
import { createMcpServer, serveStdio } from './lib/mcp-server.mjs';

const USAGE = `Usage: node sdd/scripts/sdd-mcp.mjs

  MCP server of the SDD kit over stdio (JSON-RPC 2.0, one message per line). It exposes the commands of
  sdd/commands.json as typed tools (sdd_<name>), plus sdd_projects, sdd_status and sdd_context, and the
  sdd:// resources of the project. It runs the kit scripts of the project; it implements nothing itself.
  stdout carries only the protocol; logs go to stderr.
  Register it with: node sdd/scripts/sdd-mcp-setup.mjs --project

  --help      print this text
  --version   print the kit version of this server

Exits 0 when the client closes stdin, 2 on a usage error.`;

const SERVER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function kitVersion() {
  try {
    return JSON.parse(readFileSync(join(SERVER_ROOT, 'sdd', 'kit.json'), 'utf8')).kit_version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const logError = (message) => process.stderr.write(`[sdd-mcp] ${message}\n`);
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(`${USAGE}\n`);
} else if (args.includes('--version')) {
  process.stdout.write(`${kitVersion()}\n`);
} else if (args.length > 0) {
  logError(`unknown argument ${args[0]}\n${USAGE}`);
  process.exitCode = 2;
} else {
  const projects = createProjectResolver({ serverRoot: SERVER_ROOT });
  const server = createMcpServer({ projects, serverRoot: SERVER_ROOT, version: kitVersion(), log: logError });
  await serveStdio({ server, input: process.stdin, output: process.stdout });
}
