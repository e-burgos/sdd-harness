#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeConstitution, mergeJson, renderJsonWithConflicts } from './lib/registry-merge.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const SDD = resolve(SCRIPT, '..', '..');
const REPO = resolve(SDD, '..');

const USAGE = `Usage: node sdd/scripts/sdd-merge.mjs [install] [--quiet]
       node sdd/scripts/sdd-merge.mjs status [--json]
       node sdd/scripts/sdd-merge.mjs driver json|constitution|generated <O> <A> <B> [<P>]

  Merges the registries under sdd/ by identity (id, module, spec, name, path) instead of by line, so
  specs worked in parallel stop conflicting on api.json, global.json, specs/index.json, fixes.json,
  reservations.json, schema.json, components.json and the tables of context/constitution.md.
  install   writes merge.sdd-json, merge.sdd-constitution and merge.sdd-generated to the local
            .git/config (idempotent; outside a git repository it does nothing). sdd/.gitattributes
            already points each registry at its driver. Without the drivers, git merges as text.
  driver    is what git runs (%O %A %B %P): writes the merge to <A>, exits 0 clean or 1 with
            conflict markers; the same field changed differently on both sides is a conflict.
            tasks.json and catalog.json are generated: ours is kept, then run
            pnpm sdd:rebuild-tasks-index && pnpm sdd:rebuild-catalog
  status    shows whether each driver is registered and sdd/.gitattributes has its lines.

Exits 0 ok, 1 conflict, 2 usage error.`;

const DRIVERS = {
  json: { name: 'sdd-json', label: 'SDD registries merged by identity' },
  constitution: { name: 'sdd-constitution', label: 'SDD constitution tables merged by row' },
  generated: { name: 'sdd-generated', label: 'SDD generated registries (rebuild after merge)' },
};

const JSON_REGISTRIES = [
  '/global.json',
  '/api.json',
  '/components.json',
  '/schema.json',
  '/fixes.json',
  '/reservations.json',
  '/specs/index.json',
];
const GENERATED_REGISTRIES = ['/tasks.json', '/catalog.json'];
const CONSTITUTION = '/context/constitution.md';

const ATTRIBUTE_LINES = [
  ...JSON_REGISTRIES.map((path) => `${path} merge=${DRIVERS.json.name}`),
  ...GENERATED_REGISTRIES.map((path) => `${path} merge=${DRIVERS.generated.name}`),
  `${CONSTITUTION} merge=${DRIVERS.constitution.name}`,
];

function usageError(message) {
  process.stderr.write(`[sdd-merge] ✗ ${message}\n${USAGE}\n`);
  process.exit(2);
}

function readText(file) {
  return readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function parseJson(text) {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

function mergeAsText(ancestor, current, other) {
  const result = spawnSync('git', ['merge-file', '-L', 'ours', '-L', 'base', '-L', 'theirs', current, ancestor, other], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  return result.status === 0 ? 0 : 1;
}

function reportConflicts(label, conflicts) {
  for (const conflict of conflicts) {
    process.stderr.write(`[sdd-merge] conflict in ${label}: ${conflict.path}\n`);
  }
}

function driverJson(ancestor, current, other, label) {
  const baseText = readText(ancestor);
  const base = baseText.trim() === '' ? { value: undefined } : parseJson(baseText);
  const ours = parseJson(readText(current));
  const theirs = parseJson(readText(other));
  if (!base || !ours || !theirs) return mergeAsText(ancestor, current, other);
  const { doc, conflicts } = mergeJson(base.value, ours.value, theirs.value);
  if (doc === undefined) return mergeAsText(ancestor, current, other);
  writeFileSync(current, renderJsonWithConflicts(doc, conflicts));
  reportConflicts(label, conflicts);
  return conflicts.length === 0 ? 0 : 1;
}

function driverConstitution(ancestor, current, other, label) {
  const { text, conflicts, fallback } = mergeConstitution(readText(ancestor), readText(current), readText(other));
  if (fallback) return mergeAsText(ancestor, current, other);
  writeFileSync(current, text);
  reportConflicts(label, conflicts);
  return conflicts.length === 0 ? 0 : 1;
}

function driverGenerated(label) {
  process.stderr.write(
    `[sdd-merge] ${label} is generated: kept ours. Regenerate it: pnpm sdd:rebuild-tasks-index && pnpm sdd:rebuild-catalog\n`,
  );
  return 0;
}

function runDriver(kind, files) {
  if (!DRIVERS[kind] || files.length < 3) usageError('driver needs <json|constitution|generated> <O> <A> <B> [<P>]');
  const [ancestor, current, other, pathname] = files;
  const label = pathname ?? current;
  if (kind === 'generated') return driverGenerated(label);
  return kind === 'json'
    ? driverJson(ancestor, current, other, label)
    : driverConstitution(ancestor, current, other, label);
}

function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

function repositoryRoot() {
  return git(['rev-parse', '--show-toplevel'], REPO);
}

function driverCommand(root, kind) {
  const script = relative(root, realpathSync(SCRIPT)).split('\\').join('/');
  return `node ${script} driver ${kind} %O %A %B %P`;
}

function configure(root, key, value) {
  if (git(['config', '--local', '--get', key], root) === value) return;
  git(['config', '--local', key, value], root);
}

function runInstall(quiet) {
  const root = repositoryRoot();
  if (!root) {
    if (!quiet) console.log('[sdd-merge] not a git repository: nothing to register');
    return 0;
  }
  for (const [kind, { name, label }] of Object.entries(DRIVERS)) {
    configure(root, `merge.${name}.name`, label);
    configure(root, `merge.${name}.driver`, driverCommand(root, kind));
    if (!quiet) console.log(`[sdd-merge] registered merge.${name}`);
  }
  return 0;
}

function attributeLinesPresent() {
  const file = join(SDD, '.gitattributes');
  const present = existsSync(file) ? readText(file).split('\n').map((line) => line.trim()) : [];
  return ATTRIBUTE_LINES.every((line) => present.includes(line));
}

function runStatus(asJson) {
  const root = repositoryRoot();
  const drivers = Object.fromEntries(
    Object.values(DRIVERS).map(({ name }) => [
      name,
      root ? Boolean(git(['config', '--local', '--get', `merge.${name}.driver`], root)) : false,
    ]),
  );
  const attributes = attributeLinesPresent();
  const status = { repository: Boolean(root), drivers, attributes };
  if (asJson) {
    console.log(JSON.stringify(status, null, 2));
    return 0;
  }
  console.log(`[sdd-merge] git repository : ${status.repository ? 'yes' : 'no'}`);
  for (const [name, registered] of Object.entries(drivers)) {
    console.log(`[sdd-merge] merge.${name.padEnd(16)}: ${registered ? 'registered' : 'missing'}`);
  }
  console.log(`[sdd-merge] sdd/.gitattributes: ${attributes ? 'ok' : 'missing lines'}`);
  if (Object.values(drivers).includes(false) && root) console.log('[sdd-merge] run: pnpm sdd:merge-drivers');
  return 0;
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const [command, ...rest] = argv;
  if (!command || command === '--quiet') return runInstall(argv.includes('--quiet'));
  if (command === 'driver') return runDriver(rest[0], rest.slice(1));
  if (command === 'install') return runInstall(rest.includes('--quiet'));
  if (command === 'status') return runStatus(rest.includes('--json'));
  return usageError(`unknown command "${command}"`);
}

process.exit(main(process.argv.slice(2)));
