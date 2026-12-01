#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from './lib/registry-format.mjs';
import { formatBindMarker } from './lib/session-registry.mjs';
import { buildUsage, filesFromShow, localDate, mergeFiles, normalizeCycleRef, parseTaskRequest, resolveSpecRef } from './lib/task-registry.mjs';

const SCRIPTS = fileURLToPath(new URL('.', import.meta.url));
const SDD = resolve(SCRIPTS, '..');
const REPO = resolve(SDD, '..');
const FIXES_FILE = join(SDD, 'fixes.json');
const TYPES = ['HOTFIX', 'BUGFIX', 'FIX', 'IMPROVEMENT'];
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const OPEN_STATUSES = ['pending', 'in-progress'];
const FILES_PLACEHOLDER = '- _(pending: filled in by pnpm sdd:fix close)_';
const MAX_TITLE = 120;
const DEFAULT_HOURS = 1;
const DEFAULT_JUSTIFICATION = 'Change outside an open cycle, registered through the FIX GATE.';

const USAGE = `Usage: pnpm sdd:fix <spec-id|slug|-> "<title>" --type HOTFIX|BUGFIX|FIX|IMPROVEMENT --severity critical|high|medium|low \\
         [--author <user>] [--hours N] [--description "…"] [--justification "…"] [--cycle cycle-XX] [--json]
       pnpm sdd:fix close <FIX-id> (--files a,b | --commit <sha>[,<sha>]) \\
         (--tokens <total> | --tokens-in N --tokens-out M) --model <provider/model> --effort <level> --agent <role> \\
         [--source <usageSource>] [--approx] [--duration <minutes>] [--test "<reference>"] [--json]

  Opens a fix (status in-progress) in sdd/fixes.json and writes its document from the minimal template, in
  sdd/specs/<spec>/fixes/ for a spec (open or closed) or in sdd/fixes/ when the spec is "-".
  Id: FIX-<author>-<NNN of the spec>-<seq> or FIX-<author>-<seq>. Author: --author, then git config github.user,
  then the author of the spec, then the author of the last fix.
  Prints the SDD-BIND marker so the session is bound to the fix.
  close: records usage, resolved_at and the affected files (kept ones are merged), sets status implemented,
  fills the files section of the document and runs sdd:validate.
  --json   → structured output for agents

Exits 0 ok, 1 validation red after the write, 2 usage, unknown fix or fix already closed (nothing touched).`;

function usageError(message) {
  process.stderr.write(`[sdd:fix] ✗ ${message}\n`);
  process.exit(2);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

function takeFlag(argv, name) {
  const rest = [];
  let value;
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === `--${name}`) value = argv[++index];
    else if (token.startsWith(`--${name}=`)) value = token.slice(name.length + 3);
    else rest.push(token);
  }
  return { value, rest };
}

function takeBoolean(argv, name) {
  return { value: argv.includes(`--${name}`), rest: argv.filter((token) => token !== `--${name}`) };
}

function parseCreate(argv) {
  let rest = argv;
  const flags = {};
  for (const name of ['type', 'severity', 'author', 'hours', 'description', 'justification', 'cycle']) {
    const taken = takeFlag(rest, name);
    flags[name] = taken.value;
    rest = taken.rest;
  }
  const unknown = rest.find((token) => token.startsWith('--'));
  if (unknown) usageError(`unknown option ${unknown}`);
  if (rest.length !== 2) usageError(`expected <spec|-> "<title>"\n${USAGE}`);
  return { spec: rest[0], title: rest[1].trim(), flags };
}

function checkCreate({ title, flags }) {
  if (!title) usageError('the title cannot be empty');
  if (title.length > MAX_TITLE) usageError(`the title has ${title.length} characters, the schema allows ${MAX_TITLE}`);
  if (!TYPES.includes(flags.type)) usageError(`--type must be one of ${TYPES.join('|')}`);
  if (!SEVERITIES.includes(flags.severity)) usageError(`--severity must be one of ${SEVERITIES.join('|')}`);
  if (flags.hours !== undefined && !(Number(flags.hours) >= 0)) usageError('--hours must be a non-negative number');
  if (flags.cycle !== undefined && !normalizeCycleRef(flags.cycle)) usageError(`invalid cycle "${flags.cycle}", use cycle-XX`);
}

function git(args) {
  const run = spawnSync('git', ['-C', REPO, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8' });
  return run.status === 0 ? run.stdout.trim() : null;
}

const slugOf = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

function authorFor(explicit, spec, fixes) {
  const candidates = [explicit, git(['config', 'github.user']), spec?.author, fixes.at(-1)?.author];
  const found = candidates.map(slugOf).find(Boolean);
  if (!found) usageError('cannot tell the author: pass --author <user> or set git config github.user');
  return found;
}

const specNumberOf = (specId) => /-(\d{3})-/.exec(specId)?.[1] ?? null;

function nextSequence(fixes, prefix) {
  const taken = fixes.map((fix) => new RegExp(`^${prefix}-(\\d{3})$`).exec(fix.id)?.[1]).filter(Boolean).map(Number);
  return String(Math.max(0, ...taken) + 1).padStart(3, '0');
}

function documentTemplate(id, title, description) {
  return `# ${id} — ${title}\n\n## Problema\n\n${description}\n\n## Solución aplicada\n\n### Archivos modificados\n\n${FILES_PLACEHOLDER}\n`;
}

function loadFixes() {
  const doc = readJson(FIXES_FILE) ?? { $schema: './schemas/fixes.schema.json', fixes: [] };
  if (!Array.isArray(doc.fixes)) usageError('sdd/fixes.json has no "fixes" array');
  return doc;
}

function saveFixes(doc) {
  writeFileSync(FIXES_FILE, canonicalJson(doc), 'utf8');
}

function resolveSpecArg(query) {
  if (query === '-') return null;
  const index = readJson(join(SDD, 'specs', 'index.json'));
  if (!index) usageError('sdd/specs/index.json is missing or invalid');
  const resolved = resolveSpecRef(index.specs ?? [], query);
  if (resolved.error) usageError(resolved.error);
  return resolved.spec;
}

function create(argv) {
  const request = parseCreate(argv);
  checkCreate(request);
  const { flags, title } = request;
  const spec = resolveSpecArg(request.spec);
  if (!spec && flags.cycle !== undefined) usageError('--cycle needs a spec');
  const doc = loadFixes();
  const author = authorFor(flags.author, spec, doc.fixes);
  const number = spec ? specNumberOf(spec.id) : null;
  const prefix = number ? `FIX-${author}-${number}` : `FIX-${author}`;
  const id = `${prefix}-${nextSequence(doc.fixes, prefix)}`;
  const documentPath = `${spec ? `${spec.folder}/fixes` : 'sdd/fixes'}/${id.toLowerCase()}.md`;
  const description = flags.description ?? title;
  const entry = {
    id,
    author,
    spec_id: spec?.id ?? null,
    fix_document: documentPath,
    type: flags.type,
    severity: flags.severity,
    created_at: localDate(new Date()),
    resolved_at: null,
    title,
    estimation_hours: flags.hours === undefined ? DEFAULT_HOURS : Number(flags.hours),
    description,
    justification: flags.justification ?? DEFAULT_JUSTIFICATION,
    related_modules: spec?.module ? [spec.module] : [],
    affected_files: [],
    test_reference: null,
    status: 'in-progress',
    cycle: flags.cycle === undefined ? null : normalizeCycleRef(flags.cycle),
  };
  mkdirSync(dirname(join(REPO, documentPath)), { recursive: true });
  writeFileSync(join(REPO, documentPath), documentTemplate(id, title, description), 'utf8');
  doc.fixes.push(entry);
  saveFixes(doc);
  const marker = formatBindMarker({ kind: 'fix', fix: id }, REPO);
  if (hasJson) console.log(JSON.stringify({ ok: true, fix: entry, marker }, null, 2));
  else console.log(`Opened ${id} (${entry.type}, ${entry.severity}) · ${documentPath}\n${marker}`);
}

function sddPrefix() {
  const top = git(['rev-parse', '--show-toplevel']);
  if (top === null) return 'sdd/';
  const rel = relative(top, SDD).split('\\').join('/');
  return rel ? `${rel}/` : '';
}

function filesOfCommits(commits) {
  const prefix = sddPrefix();
  return commits.flatMap((sha) => {
    if (git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]) === null) usageError(`commit "${sha}" does not exist in this repository`);
    return filesFromShow(git(['show', '--name-only', '--format=', '--first-parent', '-m', sha]) ?? '', prefix);
  });
}

function parseClose(argv) {
  const [fixId, ...flagArgs] = argv;
  if (!fixId || fixId.startsWith('--')) usageError(`close needs a FIX id\n${USAGE}`);
  const withoutTest = takeFlag(flagArgs, 'test');
  const parsed = parseTaskRequest(['-', 'cycle-01', 'TASK-001', 'done', ...withoutTest.rest]);
  if (!parsed.ok) usageError(`${parsed.message}\n${USAGE}`);
  return { fixId, request: parsed.request, test: withoutTest.value };
}

function documentWithFiles(path, files) {
  if (!existsSync(path) || files.length === 0) return;
  const text = readFileSync(path, 'utf8');
  if (!text.includes(FILES_PLACEHOLDER)) return;
  writeFileSync(path, text.replace(FILES_PLACEHOLDER, files.map((file) => `- \`${file}\``).join('\n')), 'utf8');
}

function validateKit() {
  const run = spawnSync(process.execPath, [join(SCRIPTS, 'validate-sdd.mjs')], { encoding: 'utf8', cwd: REPO });
  return { status: run.status, output: `${run.stdout ?? ''}${run.stderr ?? ''}`.trim() };
}

function close(argv) {
  const { fixId, request, test } = parseClose(argv);
  const doc = loadFixes();
  const entry = doc.fixes.find((fix) => fix.id === fixId);
  if (!entry) usageError(`${fixId} is not in sdd/fixes.json`);
  if (!OPEN_STATUSES.includes(entry.status)) usageError(`${fixId} is ${entry.status}, not open (pending | in-progress)`);
  const affected = mergeFiles(entry.affected_files ?? [], request.files, filesOfCommits(request.commits));
  Object.assign(entry, {
    status: 'implemented',
    resolved_at: localDate(new Date()),
    affected_files: affected,
    test_reference: test ?? entry.test_reference ?? null,
    usage: buildUsage(request),
  });
  saveFixes(doc);
  documentWithFiles(join(REPO, entry.fix_document), affected);
  const validation = validateKit();
  if (validation.status !== 0) {
    process.stderr.write(`${fixId} closed in sdd/fixes.json; validation is red (errors below may be unrelated to this fix)\n${validation.output}\n`);
    process.exit(1);
  }
  const total = entry.usage.tokens_total ?? entry.usage.tokens_in + entry.usage.tokens_out;
  if (hasJson) console.log(JSON.stringify({ ok: true, fix: entry }, null, 2));
  else console.log(`${fixId} implemented · ${affected.length} files · ${total.toLocaleString('en-US')} tokens · validate OK`);
}

const rawArgs = process.argv.slice(2);
const jsonFlag = takeBoolean(rawArgs, 'json');
const hasJson = jsonFlag.value;
const argvs = jsonFlag.rest;

if (argvs.includes('--help') || argvs.includes('-h')) {
  console.log(USAGE);
} else if (argvs.length === 0) {
  usageError(USAGE);
} else if (argvs[0] === 'close') {
  close(argvs.slice(1));
} else {
  create(argvs);
}
