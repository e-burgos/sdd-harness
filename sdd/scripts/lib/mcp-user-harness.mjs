import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { containerState, planRemove, planUpsert, readMcpConfig, writeMcpConfig } from '../mcp-config.mjs';
import { machineHome, machinePaths, userHome } from './mcp-machine.mjs';

export const USER_SERVER_NAME = 'sdd';
const CLAUDE_TIMEOUT_MS = 20000;
const CODEX_HEADER = new RegExp(`^\\[mcp_servers\\.(?:${USER_SERVER_NAME}|"${USER_SERVER_NAME}")\\]\\s*$`);
const CODEX_SUBTABLE = new RegExp(`^\\[mcp_servers\\.(?:${USER_SERVER_NAME}|"${USER_SERVER_NAME}")\\.`);
const VSCODE_FLAVORS = ['Code', 'Code - Insiders'];

const result = (harness, state, extra = {}) => ({ harness, state, ...extra });
const firstLine = (text) => String(text ?? '').trim().split('\n')[0] ?? '';

export function makeContext({ env = process.env, platform = process.platform } = {}) {
  return { env, platform, home: userHome(env), machine: machinePaths(machineHome(env)) };
}

const serverEntry = (ctx) => ({ command: 'node', args: [ctx.machine.entry] });
const isOwnEntry = (ctx) => (entry) =>
  entry !== null && typeof entry === 'object' && entry.command === 'node' && Array.isArray(entry.args) && entry.args.includes(ctx.machine.entry);

function jsonFileState(file, container, ctx) {
  const config = readMcpConfig(file);
  if (config.state === 'missing') return { state: 'missing' };
  if (config.state === 'broken') return { state: 'broken', detail: `${file} is not valid JSON (${config.reason}) — left as is` };
  if (containerState(config.doc, container) === 'invalid') return { state: 'broken', detail: `${file} has a "${container}" section that is not an object — left as is` };
  const entry = config.doc[container]?.[USER_SERVER_NAME];
  if (entry === undefined) return { state: 'missing' };
  return isOwnEntry(ctx)(entry) ? { state: 'registered' } : { state: 'broken', detail: `${file} has its own "${USER_SERVER_NAME}" entry — kept as is` };
}

function jsonFileApply(file, container, entry, ctx, enabled) {
  const config = readMcpConfig(file);
  if (config.state === 'broken') return jsonFileState(file, container, ctx);
  const doc = config.state === 'ok' ? config.doc : {};
  if (!enabled && config.state === 'missing') return { state: 'missing', changed: false };
  const plan = enabled
    ? planUpsert(doc, container, USER_SERVER_NAME, entry, isOwnEntry(ctx))
    : planRemove(doc, container, USER_SERVER_NAME, isOwnEntry(ctx));
  if (plan.outcome === 'custom' || plan.outcome === 'invalid-container') return jsonFileState(file, container, ctx);
  const changed = ['created', 'updated', 'removed'].includes(plan.outcome) ? writeMcpConfig(file, plan.doc) : false;
  return { state: enabled ? 'registered' : 'missing', changed };
}

function worst(states) {
  const order = ['broken', 'missing', 'registered'];
  return order.find((state) => states.some((item) => item.state === state)) ?? 'missing';
}

function combine(harness, parts, changed = false) {
  const details = parts.map((part) => part.detail).filter(Boolean);
  return result(harness, worst(parts), { ...(details.length ? { detail: details.join('; ') } : {}), ...(changed ? { changed: true } : {}) });
}

function runClaude(ctx, args) {
  const win = ctx.platform === 'win32';
  const quoted = win ? args.map((arg) => (/[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg)) : args;
  return spawnSync('claude', quoted, { env: ctx.env, encoding: 'utf8', timeout: CLAUDE_TIMEOUT_MS, shell: win, windowsHide: true });
}

const claude = {
  id: 'claude',
  detect(ctx) {
    const run = runClaude(ctx, ['--version']);
    return !run.error && run.status === 0;
  },
  state(ctx) {
    const run = runClaude(ctx, ['mcp', 'get', USER_SERVER_NAME]);
    if (run.error) return result('claude', 'broken', { detail: `claude mcp get failed: ${firstLine(run.error.message)}` });
    if (run.status !== 0) return result('claude', 'missing');
    const text = `${run.stdout}`;
    if (!/scope:\s*user/i.test(text)) return result('claude', 'missing');
    return text.includes(ctx.machine.entry)
      ? result('claude', 'registered')
      : result('claude', 'broken', { detail: `claude has its own user-scope "${USER_SERVER_NAME}" server — kept as is` });
  },
  register(ctx) {
    const before = claude.state(ctx);
    if (before.state !== 'missing') return before;
    const run = runClaude(ctx, ['mcp', 'add', '--scope', 'user', USER_SERVER_NAME, '--', 'node', ctx.machine.entry]);
    if (run.error || run.status !== 0) return result('claude', 'broken', { detail: `claude mcp add failed: ${firstLine(run.error?.message ?? run.stderr ?? run.stdout)}` });
    return result('claude', 'registered', { changed: true });
  },
  unregister(ctx) {
    const before = claude.state(ctx);
    if (before.state !== 'registered') return before;
    const run = runClaude(ctx, ['mcp', 'remove', '--scope', 'user', USER_SERVER_NAME]);
    if (run.error || run.status !== 0) return result('claude', 'broken', { detail: `claude mcp remove failed: ${firstLine(run.error?.message ?? run.stderr ?? run.stdout)}` });
    return result('claude', 'missing', { changed: true });
  },
};

const geminiDir = (ctx) => join(ctx.home, '.gemini');
const geminiFile = (ctx) => join(geminiDir(ctx), 'settings.json');

const gemini = {
  id: 'gemini',
  detect: (ctx) => existsSync(geminiDir(ctx)),
  state: (ctx) => combine('gemini', [jsonFileState(geminiFile(ctx), 'mcpServers', ctx)]),
  register: (ctx) => {
    const applied = jsonFileApply(geminiFile(ctx), 'mcpServers', serverEntry(ctx), ctx, true);
    return combine('gemini', [applied], applied.changed);
  },
  unregister: (ctx) => {
    const applied = jsonFileApply(geminiFile(ctx), 'mcpServers', serverEntry(ctx), ctx, false);
    return combine('gemini', [applied], applied.changed);
  },
};

function vscodeUserDirs(ctx) {
  const base = {
    darwin: join(ctx.home, 'Library', 'Application Support'),
    linux: join(ctx.home, '.config'),
    win32: ctx.env.APPDATA ?? join(ctx.home, 'AppData', 'Roaming'),
  }[ctx.platform];
  if (!base) return [];
  return VSCODE_FLAVORS.map((flavor) => join(base, flavor, 'User')).filter((dir) => existsSync(dir));
}

const vscodeEntry = (ctx) => ({ type: 'stdio', ...serverEntry(ctx) });

const vscode = {
  id: 'vscode',
  detect: (ctx) => vscodeUserDirs(ctx).length > 0,
  state: (ctx) => combine('vscode', vscodeUserDirs(ctx).map((dir) => jsonFileState(join(dir, 'mcp.json'), 'servers', ctx))),
  register(ctx) {
    const parts = vscodeUserDirs(ctx).map((dir) => jsonFileApply(join(dir, 'mcp.json'), 'servers', vscodeEntry(ctx), ctx, true));
    return combine('vscode', parts, parts.some((part) => part.changed));
  },
  unregister(ctx) {
    const parts = vscodeUserDirs(ctx).map((dir) => jsonFileApply(join(dir, 'mcp.json'), 'servers', vscodeEntry(ctx), ctx, false));
    return combine('vscode', parts, parts.some((part) => part.changed));
  },
};

const tomlString = (value) => `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const codexDir = (ctx) => join(ctx.home, '.codex');
const codexFile = (ctx) => join(codexDir(ctx), 'config.toml');

function codexBlock(ctx, eol) {
  return ['[mcp_servers.sdd]', 'command = "node"', `args = [${tomlString(ctx.machine.entry)}]`].join(eol);
}

function codexRead(ctx) {
  const file = codexFile(ctx);
  if (!existsSync(file)) return { state: 'missing', text: '' };
  try {
    return { state: 'ok', text: readFileSync(file, 'utf8') };
  } catch (error) {
    return { state: 'broken', detail: `${file} is unreadable (${firstLine(error.message)}) — left as is` };
  }
}

function codexBlockRange(lines) {
  const start = lines.findIndex((line) => CODEX_HEADER.test(line));
  if (start === -1) return null;
  let end = lines.findIndex((line, index) => index > start && line.startsWith('['));
  if (end === -1) end = lines.length;
  return { start, end };
}

function codexInspect(ctx) {
  const read = codexRead(ctx);
  if (read.state !== 'ok') return read;
  const lines = read.text.split(/\r?\n/);
  if (lines.some((line) => CODEX_SUBTABLE.test(line))) {
    return { state: 'broken', detail: `${codexFile(ctx)} has its own "${USER_SERVER_NAME}" server settings — kept as is` };
  }
  const range = codexBlockRange(lines);
  if (range === null) return { state: 'missing', text: read.text, lines };
  const body = lines.slice(range.start, range.end).join('\n');
  const own = body.includes(`command = "node"`) && body.includes(tomlString(ctx.machine.entry));
  return own
    ? { state: 'registered', text: read.text, lines, range }
    : { state: 'broken', detail: `${codexFile(ctx)} has its own "${USER_SERVER_NAME}" server — kept as is` };
}

function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

const codex = {
  id: 'codex',
  detect: (ctx) => existsSync(codexDir(ctx)),
  state(ctx) {
    const inspected = codexInspect(ctx);
    return result('codex', inspected.state, inspected.detail ? { detail: inspected.detail } : {});
  },
  register(ctx) {
    const inspected = codexInspect(ctx);
    if (inspected.state !== 'missing') return result('codex', inspected.state, inspected.detail ? { detail: inspected.detail } : {});
    const eol = inspected.text.includes('\r\n') ? '\r\n' : '\n';
    const separator = inspected.text === '' ? '' : inspected.text.endsWith('\n') ? eol : `${eol}${eol}`;
    writeText(codexFile(ctx), `${inspected.text}${separator}${codexBlock(ctx, eol)}${eol}`);
    return result('codex', 'registered', { changed: true });
  },
  unregister(ctx) {
    const inspected = codexInspect(ctx);
    if (inspected.state !== 'registered') return result('codex', inspected.state, inspected.detail ? { detail: inspected.detail } : {});
    const eol = inspected.text.includes('\r\n') ? '\r\n' : '\n';
    const kept = [...inspected.lines.slice(0, inspected.range.start), ...inspected.lines.slice(inspected.range.end)];
    writeText(codexFile(ctx), kept.join(eol));
    return result('codex', 'missing', { changed: true });
  },
};

export const USER_HARNESSES = [claude, gemini, vscode, codex];

const guarded = (adapter, action, ctx) => {
  try {
    return adapter[action](ctx);
  } catch (error) {
    return result(adapter.id, 'broken', { detail: firstLine(error.message) });
  }
};

function present(adapter, ctx) {
  try {
    return adapter.detect(ctx);
  } catch {
    return false;
  }
}

function sweep(action, ctx) {
  return USER_HARNESSES.map((adapter) => (present(adapter, ctx) ? guarded(adapter, action, ctx) : result(adapter.id, 'absent')));
}

export const userStates = (ctx = makeContext()) => sweep('state', ctx);
export const registerUser = (ctx = makeContext()) => sweep('register', ctx);
export const unregisterUser = (ctx = makeContext()) => sweep('unregister', ctx);
