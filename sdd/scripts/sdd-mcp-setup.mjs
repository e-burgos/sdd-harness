#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  SDD_MCP_SERVER_NAME,
  applyRegistration,
  readToolsDocument,
  registrationStates,
  sddMcpEnabled,
} from './lib/mcp-register.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER = join(ROOT, 'sdd', 'scripts', 'sdd-mcp.mjs');
const TOOLS_FILE = join(ROOT, 'sdd', 'tools.json');
const PROBE_TIMEOUT_MS = 5000;

const USAGE = `Usage: pnpm sdd:mcp [--project] [--quiet]
       pnpm sdd:mcp --status [--json]
       pnpm sdd:mcp --enable | --disable

  Registers (or removes) the "sdd" MCP server of the kit in this repo: .mcp.json (Claude Code),
  .vscode/mcp.json (Copilot) and .gemini/settings.json (Gemini CLI, Antigravity), all with
  \`node sdd/scripts/sdd-mcp.mjs\`. Idempotent; other entries and an own "sdd" entry are never touched.
  The switch is sdd/tools.json -> sdd_mcp.enabled (missing means on).

  --project   register or remove according to the switch (default; what setup:agents runs, never fails)
  --status    switch, registration per file and a real initialize against the server (5 s)
  --enable    sdd_mcp.enabled = true, then register
  --disable   sdd_mcp.enabled = false, then remove the entries
  --quiet     print nothing unless something changed or cannot be done
  --json      structured output for --status

Exits 0 ok; --status exits 1 when the switch is on and the server does not answer; 2 on a usage error.`;

const FLAGS = new Set(['--project', '--status', '--enable', '--disable', '--quiet', '--json', '--help']);
const args = process.argv.slice(2);
const unknown = args.find((arg) => !FLAGS.has(arg));
const has = (flag) => args.includes(flag);
const say = (line) => process.stdout.write(`${line}\n`);
const warnLine = (line) => process.stderr.write(`[sdd-mcp-setup] ${line}\n`);

function probeServer() {
  return new Promise((done) => {
    const child = spawn(process.execPath, [SERVER], { cwd: ROOT, stdio: ['pipe', 'pipe', 'ignore'] });
    const replies = new Map();
    const finish = (result) => {
      clearTimeout(timer);
      child.kill();
      done(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: `no answer in ${PROBE_TIMEOUT_MS / 1000} s` }), PROBE_TIMEOUT_MS);
    child.on('error', (error) => finish({ ok: false, error: error.message }));
    child.on('exit', () => finish({ ok: false, error: 'the server exited before answering' }));
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const message = JSON.parse(line);
        replies.set(message.id, message);
      } catch {
        return;
      }
      if (!replies.has(1) || !replies.has(2)) return;
      const init = replies.get(1).result;
      const tools = replies.get(2).result?.tools;
      finish({ ok: Boolean(init), protocolVersion: init?.protocolVersion, name: init?.serverInfo?.name, version: init?.serverInfo?.version, tools: tools?.length ?? 0 });
    });
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sdd-mcp-setup', version: '1' } } });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
  });
}

function writeSwitch(enabled) {
  const { state, doc } = readToolsDocument(ROOT);
  if (state === 'broken') throw new Error('sdd/tools.json is not valid JSON — fix it first');
  const next = { ...(doc ?? { rtk: { enabled: true } }), sdd_mcp: { ...(doc?.sdd_mcp ?? {}), enabled } };
  writeFileSync(TOOLS_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
}

function reportOutcomes(outcomes, quiet) {
  for (const [file, { outcome, reason }] of Object.entries(outcomes)) {
    if (outcome === 'broken') warnLine(`${file} is not valid JSON (${reason}) — left as is; add the "${SDD_MCP_SERVER_NAME}" entry by hand`);
    else if (outcome === 'custom') warnLine(`${file} has your own "${SDD_MCP_SERVER_NAME}" entry — kept as is`);
    else if (outcome === 'invalid-container') warnLine(`${file} has a servers section that is not an object — left as is`);
    else if (!quiet || ['created', 'updated', 'removed'].includes(outcome)) say(`mcp ${file}: ${outcome}`);
  }
}

function runProject(quiet) {
  const { state, doc } = readToolsDocument(ROOT);
  if (state === 'broken') warnLine('sdd/tools.json is not valid JSON — using the default (on)');
  reportOutcomes(applyRegistration(ROOT, sddMcpEnabled(doc)), quiet);
}

async function runStatus(asJson) {
  const { doc } = readToolsDocument(ROOT);
  const enabled = sddMcpEnabled(doc);
  const server = existsSync(SERVER) ? await probeServer() : { ok: false, error: 'sdd/scripts/sdd-mcp.mjs is missing' };
  const status = { enabled, registered: registrationStates(ROOT), server };
  if (asJson) say(JSON.stringify(status, null, 2));
  else {
    say(`sdd_mcp: ${enabled ? 'on' : 'off'}`);
    for (const [file, state] of Object.entries(status.registered)) say(`  ${file}: ${state}`);
    say(server.ok ? `server: ${server.name} ${server.version} · protocol ${server.protocolVersion} · ${server.tools} tools` : `server: ${server.error}`);
  }
  return enabled && !server.ok ? 1 : 0;
}

async function main() {
  if (has('--help')) return say(USAGE);
  if (unknown) {
    process.stderr.write(`unknown option ${unknown}\n${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  if (has('--status')) {
    process.exitCode = await runStatus(has('--json'));
    return;
  }
  if (has('--enable') || has('--disable')) {
    writeSwitch(has('--enable'));
    say(`tools.json: sdd_mcp.enabled = ${has('--enable')}`);
  }
  runProject(has('--quiet'));
}

try {
  await main();
} catch (error) {
  if (has('--project') || args.length === 0 || has('--quiet')) warnLine(`skipped: ${error.message}`);
  else {
    process.stderr.write(`✗ ${error.message}\n`);
    process.exitCode = 1;
  }
}
