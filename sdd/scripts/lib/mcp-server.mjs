import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import {
  PROJECT_ARG,
  TOOL_PREFIX,
  buildArgv,
  readCatalog,
  toolNameOf,
  toolOf,
  validateArguments,
} from './mcp-catalog.mjs';
import { DEFAULT_TIMEOUT_SECONDS, kitScriptPath, runKitScript } from './mcp-exec.mjs';
import { INVALID_PARAMS, McpError } from './mcp-projects.mjs';
import { listResources, listTemplates, readResource } from './mcp-resources.mjs';
import { createOwnTools } from './mcp-tools.mjs';

export const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const METHOD_NOT_FOUND = -32601;
const INVALID_REQUEST = -32600;
const PARSE_ERROR = -32700;
const INTERNAL_ERROR = -32603;
const PROJECTLESS_TOOLS = ['projects', 'status'];
const MARKER_LINE = /^SDD-BIND\s.+$/m;

export const SERVER_INSTRUCTIONS = [
  'SDD kit operations as typed tools (sdd_*): call sdd_status first; sdd_projects lists the known projects and every tool accepts "project".',
  'Playbooks (which tool to call and when) are in the sdd-kit skill.',
].join('\n');

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const success = (id, result) => ({ jsonrpc: '2.0', id, result });
const failureOf = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

const textResult = (text, structured, isError) => ({
  content: [{ type: 'text', text }],
  ...(structured === undefined ? {} : { structuredContent: structured }),
  isError,
});

export function negotiateProtocol(requested) {
  return SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0];
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

const headerOf = (run) => (run.exitCode === 2 ? '[exit 2: invalid arguments]\n' : `[exit ${run.exitCode}]\n`);

export function resultOfRun(command, run) {
  if (run.failure !== null) {
    const text = `Could not run ${command.script}: ${run.failure}`;
    return textResult(text, { exitCode: run.exitCode, output: text }, true);
  }
  const stdout = run.stdout.trim();
  const stderr = run.stderr.trim();
  const output = [stdout, stderr].filter(Boolean).join('\n');
  const parsed = command.output === 'json' ? parseJsonObject(stdout) : null;
  const marker = command.binds && typeof parsed?.marker === 'string' && MARKER_LINE.test(parsed.marker) ? `\n${parsed.marker}` : '';
  const body = `${output}${marker}`;
  const text = run.exitCode === 0 ? body : `${headerOf(run)}${body}`;
  return textResult(text, parsed ?? { exitCode: run.exitCode, output }, run.exitCode !== 0);
}

function invalidArguments(problems) {
  const text = `Invalid arguments:\n${problems.map((problem) => `- ${problem}`).join('\n')}`;
  return textResult(text, { error: 'invalid arguments', problems }, true);
}

export function createMcpServer({ projects, serverRoot, version = '0.0.0', log = () => undefined }) {
  const serverCatalog = serverRoot ? readCatalog(join(serverRoot, 'sdd', 'commands.json')) : { commands: [], problems: [], error: 'no project kit next to this server' };
  const ownTools = createOwnTools({ projects });

  const catalogOf = (project) => {
    const own = project ? readCatalog(join(project.path, 'sdd', 'commands.json')) : null;
    const chosen = own && own.error === null ? own : serverCatalog;
    for (const problem of chosen.problems) log(`commands.json: ${problem}`);
    return chosen.commands;
  };

  const toolsFor = (project) => {
    const commands = catalogOf(project);
    const own = project === null && commands.length === 0 ? ownTools.filter((tool) => PROJECTLESS_TOOLS.includes(tool.name)) : ownTools;
    return [...commands.map(toolOf), ...own.map(toolOf)];
  };

  const callOwn = async (tool, args) => {
    const problems = validateArguments(tool, args);
    if (problems.length > 0) return invalidArguments(problems);
    const project = tool.project === false ? null : projects.resolve(args[PROJECT_ARG]);
    const outcome = await tool.run(args, project);
    return textResult(outcome.text, outcome.structured, outcome.isError ?? false);
  };

  const callCatalog = async (command, args, project) => {
    const problems = validateArguments(command, args);
    if (problems.length > 0) return invalidArguments(problems);
    if (!existsSync(kitScriptPath(project.path, command.script))) {
      const text = `${command.script} is not in ${project.name} (sdd/scripts/): its kit is older than this tool — run \`harness update sdd\` there.`;
      return textResult(text, { error: text }, true);
    }
    const run = await runKitScript(project.path, command.script, buildArgv(command, args), {
      timeoutSeconds: command.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS,
    });
    return resultOfRun(command, run);
  };

  const callTool = async (params) => {
    const name = params?.name;
    if (typeof name !== 'string') throw new McpError(INVALID_PARAMS, 'tools/call needs a tool name');
    const args = params.arguments ?? {};
    const own = ownTools.find((tool) => toolNameOf(tool) === name);
    if (own) return callOwn(own, args);
    const project = projects.resolve(isPlainObject(args) ? args[PROJECT_ARG] : undefined);
    const command = catalogOf(project).find((item) => toolNameOf(item) === name);
    if (!command) throw new McpError(INVALID_PARAMS, `Unknown tool "${name}" in ${project.name} (${TOOL_PREFIX}* tools of its sdd/commands.json)`);
    return callCatalog(command, args, project);
  };

  const dispatch = async (method, params) => {
    if (method === 'initialize') {
      return {
        protocolVersion: negotiateProtocol(params?.protocolVersion),
        capabilities: { tools: { listChanged: false }, resources: {} },
        serverInfo: { name: 'sdd', version },
        instructions: SERVER_INSTRUCTIONS,
      };
    }
    if (method === 'ping') return {};
    if (method === 'tools/list') return { tools: toolsFor(projects.tryDefault()) };
    if (method === 'tools/call') return callTool(params);
    if (method === 'resources/list') return { resources: listResources(projects.sessionRoots()) };
    if (method === 'resources/templates/list') return { resourceTemplates: listTemplates(projects.sessionRoots()) };
    if (method === 'resources/read') return { contents: readResource((name) => projects.resolve(name), params?.uri) };
    throw new McpError(METHOD_NOT_FOUND, `Method not found: ${method}`);
  };

  const handle = async (message) => {
    if (!isPlainObject(message) || message.jsonrpc !== '2.0') return failureOf(null, INVALID_REQUEST, 'Invalid Request');
    if (typeof message.method !== 'string') return null;
    const isNotification = message.id === undefined || message.id === null;
    try {
      const result = await dispatch(message.method, message.params);
      return isNotification ? null : success(message.id, result);
    } catch (error) {
      if (isNotification) return null;
      if (error instanceof McpError) return failureOf(message.id, error.code, error.message);
      log(`internal error in ${message.method}: ${error?.stack ?? error}`);
      return failureOf(message.id, INTERNAL_ERROR, `Internal error: ${error?.message ?? error}`);
    }
  };

  const handleLine = async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return failureOf(null, PARSE_ERROR, 'Parse error');
    }
    return handle(message);
  };

  return { handle, handleLine, toolsFor };
}

export function serveStdio({ server, input, output }) {
  const pending = new Set();
  const reader = createInterface({ input, crlfDelay: Infinity });
  const write = (message) => output.write(`${JSON.stringify(message)}\n`);
  reader.on('line', (line) => {
    if (line.trim() === '') return;
    const work = server.handleLine(line).then((response) => {
      if (response !== null) write(response);
    });
    pending.add(work);
    work.finally(() => pending.delete(work));
  });
  return new Promise((resolve) => {
    reader.on('close', () => Promise.allSettled([...pending]).then(resolve));
  });
}
