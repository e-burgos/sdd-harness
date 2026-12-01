#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from './lib/registry-format.mjs';
import {
  closedReservations,
  describeRange,
  dropReservations,
  firstFreeRange,
  isOpenStatus,
  migrationPrefixOf,
  nextMigrationPrefix,
  openReservations,
  reservationFor,
  reservedNumbers,
  sameApp,
  upsertReservation,
  usedNumbers,
} from './lib/reservations.mjs';
import { localDate, resolveSpecRef } from './lib/task-registry.mjs';

const SDD = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const REPO = resolve(SDD, '..');
const RESERVATIONS_FILE = join(SDD, 'reservations.json');
const SKIPPED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nx']);
const MIGRATION_ROOTS = ['apps', 'libs', 'prisma'];
const MAX_DEPTH = 6;

const USAGE = `Usage: pnpm sdd:reserve <spec-id|slug> [--app <app-key>] [--ep N] [--comp N] [--migration] [--json]
       pnpm sdd:reserve release <spec-id|slug> [--app <app-key>] [--json]
       pnpm sdd:reserve prune [--json]
       pnpm sdd:reserve list [--json]

  Reserves N consecutive endpoint ids (--ep), N component ids (--comp) and/or the next migration
  prefix (--migration) for a spec, so specs worked in parallel never pick the same ones.
  Ids are correlative per app-key: --app defaults to the app of the spec in sdd/specs/index.json.
  A free range is the first run of N ids (gaps included) that is not in api.json / components.json
  nor reserved by another open spec, in this worktree and in every other worktree of the repo.
  Ids use 3 digits up to 999 and 4 digits up to 9999.
  Idempotent: a spec that already holds a reservation of a kind for the app gets it reported, not a second one.
  release  → drops the reservations of a spec (all its apps, or only --app).
  prune    → drops reservations of completed / cancelled specs and of specs missing from specs/index.json.
  list     → prints the reservations of this worktree and the open ones of the others.
  The file sdd/reservations.json is created on the first reservation (policy "warn").
  --json   → structured output for agents

Exits 0 ok, 1 nothing free or a nonexistent spec state, 2 on a usage error.`;

const args = process.argv.slice(2);
const json = args.includes('--json');

function usageError(message) {
  process.stderr.write(`[sdd:reserve] ✗ ${message}\n`);
  process.exit(2);
}

function failWith(message) {
  process.stderr.write(`[sdd:reserve] ✗ ${message}\n`);
  process.exit(1);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const [name, inline] = token.slice(2).split(/=(.*)/s);
    if (['json', 'migration', 'help'].includes(name)) flags[name] = true;
    else if (['app', 'ep', 'comp'].includes(name)) {
      const value = inline ?? argv[++index];
      if (value === undefined) usageError(`--${name} needs a value`);
      flags[name] = value;
    } else usageError(`unknown option --${name}`);
  }
  return { flags, positional };
}

function countOf(flags, name) {
  if (flags[name] === undefined) return null;
  if (!/^\d+$/.test(flags[name]) || Number(flags[name]) < 1) usageError(`--${name} must be a positive integer`);
  return Number(flags[name]);
}

function readState(root) {
  const sdd = join(root, 'sdd');
  const specs = readJson(join(sdd, 'specs', 'index.json'))?.specs ?? [];
  const file = readJson(join(sdd, 'reservations.json'));
  return {
    root,
    specs,
    statusBySpec: new Map(specs.map((spec) => [spec.id, spec.status])),
    reservations: Array.isArray(file?.reservations) ? file.reservations : [],
    migrationsDirs: Array.isArray(file?.migrations_dirs) ? file.migrations_dirs : [],
    api: readJson(join(sdd, 'api.json')),
    components: readJson(join(sdd, 'components.json')),
  };
}

function otherWorktreeRoots() {
  const run = spawnSync('git', ['-C', REPO, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
  if (run.status !== 0) return [];
  const self = realpathSync(REPO);
  return run.stdout
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .filter((path) => existsSync(join(path, 'sdd')) && realpathSync(path) !== self);
}

function migrationFolders(root, extra) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > MAX_DEPTH) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIPPED_DIRS.has(entry.name)) continue;
      if (entry.name === 'migrations') found.push(join(dir, entry.name));
      else walk(join(dir, entry.name), depth + 1);
    }
  };
  for (const name of MIGRATION_ROOTS) if (existsSync(join(root, name))) walk(join(root, name), 1);
  if (existsSync(join(root, 'migrations'))) found.push(join(root, 'migrations'));
  for (const dir of extra) if (existsSync(join(root, dir))) found.push(join(root, dir));
  return [...new Set(found)];
}

function migrationPrefixesIn(root, extra) {
  return migrationFolders(root, extra)
    .flatMap((folder) => readdirSync(folder))
    .map(migrationPrefixOf)
    .filter(Boolean);
}

function currentState() {
  const state = readState(REPO);
  if (!state.specs.length) usageError('sdd/specs/index.json is missing or has no specs');
  return state;
}

function worldOf(state) {
  const others = otherWorktreeRoots().map(readState);
  const everyone = [state, ...others];
  return {
    others,
    openReservations: everyone.flatMap((one) => openReservations(one.reservations, one.statusBySpec)),
    used: (kind, app) => {
      const key = kind === 'ep' ? 'api' : 'components';
      return new Set(everyone.flatMap((one) => [...usedNumbers(one[key], kind, app)]));
    },
    migrationPrefixes: everyone.flatMap((one) => migrationPrefixesIn(one.root, one.migrationsDirs)),
  };
}

function loadFile() {
  const current = readJson(RESERVATIONS_FILE);
  return current ?? { $schema: './schemas/reservations.schema.json', policy: 'warn', reservations: [] };
}

function save(file, reservations) {
  writeFileSync(RESERVATIONS_FILE, canonicalJson({ ...file, reservations }), 'utf8');
}

function reserveRange(kind, count, app, world, owner) {
  const taken = new Set([...world.used(kind, app), ...reservedNumbers(world.openReservations, kind, app)]);
  const range = firstFreeRange(taken, count);
  if (!range) failWith(`no free run of ${count} ${kind === 'ep' ? 'endpoint' : 'component'} id(s) is left for ${owner} (limit 9999)`);
  return range;
}

function reserve(positional, flags) {
  const state = currentState();
  const resolved = resolveSpecRef(state.specs, positional[0]);
  if (resolved.error) usageError(resolved.error);
  const spec = resolved.spec;
  if (!isOpenStatus(spec.status)) failWith(`${spec.id} is ${spec.status}: nothing to reserve`);
  const requested = { ep: countOf(flags, 'ep'), comp: countOf(flags, 'comp'), migration: Boolean(flags.migration) };
  if (requested.ep === null && requested.comp === null && !requested.migration) usageError(`nothing to reserve: pass --ep N, --comp N and/or --migration\n${USAGE}`);
  const app = flags.app ?? spec.app;
  if (!/^((apps|libs|tools)\/)?[a-z][a-z0-9-]*$/.test(app)) usageError(`invalid app-key "${app}"`);
  const file = loadFile();
  const world = worldOf(state);
  const held = reservationFor(file.reservations, spec.id, app);
  const parts = {};
  const already = [];
  for (const kind of ['ep', 'comp']) {
    if (requested[kind] === null) continue;
    if (held?.[kind]) already.push(kind);
    else parts[kind] = reserveRange(kind, requested[kind], app, world, spec.id);
  }
  if (requested.migration) {
    if (held?.migration) already.push('migration');
    else parts.migration = nextMigrationPrefix(world.migrationPrefixes, world.openReservations.map((r) => r.migration).filter(Boolean));
  }
  if (Object.keys(parts).length) save(file, upsertReservation(file.reservations, spec.id, app, localDate(new Date()), parts));
  report(spec.id, app, parts, held, already);
}

function describeParts(parts) {
  return [
    parts.ep && describeRange('ep', parts.ep),
    parts.comp && describeRange('comp', parts.comp),
    parts.migration && `migration ${parts.migration}`,
  ].filter(Boolean);
}

function report(spec, app, parts, held, already) {
  if (json) {
    console.log(JSON.stringify({ ok: true, spec, app, reserved: parts, already: Object.fromEntries(already.map((kind) => [kind, held[kind]])) }, null, 2));
    return;
  }
  if (Object.keys(parts).length) console.log(`Reserved for ${spec} (${app}): ${describeParts(parts).join(' · ')}`);
  if (already.length) console.log(`Already reserved for ${spec} (${app}): ${describeParts(Object.fromEntries(already.map((kind) => [kind, held[kind]]))).join(' · ')} — nothing new`);
}

function release(positional, flags) {
  const state = currentState();
  const resolved = resolveSpecRef(state.specs, positional[0]);
  if (resolved.error) usageError(resolved.error);
  const file = loadFile();
  const matches = (reservation) => reservation.spec === resolved.spec.id && (!flags.app || sameApp(reservation.app, flags.app));
  const dropped = file.reservations.filter(matches);
  if (dropped.length) save(file, dropReservations(file.reservations, matches));
  summarize('released', `${resolved.spec.id} holds no reservation to release`, dropped);
}

function prune() {
  const state = currentState();
  const file = loadFile();
  const dead = closedReservations(file.reservations, state.statusBySpec);
  if (dead.length) save(file, dropReservations(file.reservations, (reservation) => dead.includes(reservation)));
  summarize('pruned', 'nothing to prune', dead);
}

function summarize(done, nothing, dropped) {
  if (json) console.log(JSON.stringify({ ok: true, [done]: dropped }, null, 2));
  else console.log(dropped.length ? `${done} ${dropped.length} reservation(s): ${dropped.map((r) => `${r.spec} (${r.app})`).join(', ')}` : nothing);
}

function list() {
  const state = currentState();
  const rows = [
    ...state.reservations.map((reservation) => ({ ...reservation, worktree: state.root, status: state.statusBySpec.get(reservation.spec) ?? 'unknown' })),
    ...otherWorktreeRoots()
      .map(readState)
      .flatMap((one) => openReservations(one.reservations, one.statusBySpec).map((reservation) => ({ ...reservation, worktree: one.root, status: one.statusBySpec.get(reservation.spec) }))),
  ];
  if (json) {
    console.log(JSON.stringify({ ok: true, reservations: rows }, null, 2));
    return;
  }
  if (!rows.length) console.log('No reservations.');
  for (const row of rows) console.log(`${row.spec} (${row.app}) [${row.status}] ${describeParts(row).join(' · ')}${row.worktree === state.root ? '' : ` · worktree ${row.worktree}`}`);
}

const { flags, positional } = parseArgs(args);
if (flags.help || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}
const [command] = positional;
if (command === 'prune') prune();
else if (command === 'list') list();
else if (command === 'release') {
  if (positional.length < 2) usageError(`release needs a spec\n${USAGE}`);
  release(positional.slice(1), flags);
} else if (positional.length === 1) reserve(positional, flags);
else usageError(USAGE);
