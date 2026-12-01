import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { canonicalJson } from './registry-format.mjs';

export const MACHINE_DIR_NAME = '.sdd-harness';
export const SERVER_ENTRY = 'sdd-mcp.mjs';
export const SERVER_META = 'server.json';
export const DECISIONS = ['accepted', 'declined'];

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

export const userHome = (env = process.env) => (env.SDD_USER_HOME ? resolve(env.SDD_USER_HOME) : homedir());

export const machineHome = (env = process.env) =>
  env.SDD_HARNESS_HOME ? resolve(env.SDD_HARNESS_HOME) : join(userHome(env), MACHINE_DIR_NAME);

export function machinePaths(home = machineHome()) {
  const mcpDir = join(home, 'mcp');
  const server = join(mcpDir, 'server');
  return {
    home,
    config: join(home, 'config.json'),
    projects: join(home, 'projects.json'),
    mcpDir,
    server,
    entry: join(server, SERVER_ENTRY),
    serverTmp: join(mcpDir, 'server.tmp'),
    serverOld: join(mcpDir, 'server.old'),
  };
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

export function compareVersions(a, b) {
  const parse = (value) => String(value ?? '0').split('-')[0].split('.').map((part) => Number.parseInt(part, 10) || 0);
  const [left, right] = [parse(a), parse(b)];
  for (let index = 0; index < Math.max(left.length, right.length, 3); index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta < 0 ? -1 : 1;
  }
  return 0;
}

export function readMachineConfig(home = machineHome()) {
  const doc = readJson(machinePaths(home).config);
  const config = isPlainObject(doc) ? doc : {};
  return {
    doc: config,
    decision: DECISIONS.includes(config.user_registration) ? config.user_registration : null,
    decided_at: typeof config.decided_at === 'string' ? config.decided_at : null,
    server_version: typeof config.server_version === 'string' ? config.server_version : null,
  };
}

export function writeMachineConfig(home, patch) {
  const next = { ...readMachineConfig(home).doc };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  if (!Object.hasOwn(next, 'user_registration')) next.user_registration = null;
  writeAtomic(machinePaths(home).config, canonicalJson(next));
}

export function setDecision(home, decision) {
  if (!DECISIONS.includes(decision)) throw new Error(`decision must be one of ${DECISIONS.join(', ')}`);
  writeMachineConfig(home, { user_registration: decision, decided_at: new Date().toISOString() });
}

export function serverFiles(scriptsDir) {
  const root = resolve(scriptsDir);
  const found = new Set([join(root, SERVER_ENTRY)]);
  const queue = [join(root, SERVER_ENTRY)];
  while (queue.length > 0) {
    const file = queue.pop();
    let source = '';
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const match of source.matchAll(IMPORT_RE)) {
      const target = resolve(dirname(file), match[1]);
      if (relative(root, target).startsWith('..') || found.has(target) || !existsSync(target)) continue;
      found.add(target);
      queue.push(target);
    }
  }
  return [...found].map((file) => relative(root, file)).sort();
}

export function sourceKitVersion(scriptsDir, fallback = null) {
  const kit = readJson(join(scriptsDir, '..', 'kit.json'));
  if (typeof kit?.kit_version === 'string') return kit.kit_version;
  return fallback;
}

export function installedServer(home = machineHome()) {
  const paths = machinePaths(home);
  const installed = existsSync(paths.entry);
  const meta = readJson(join(paths.server, SERVER_META));
  const version = typeof meta?.kit_version === 'string' ? meta.kit_version : readMachineConfig(home).server_version;
  return { installed, version: installed ? version : null, entry: paths.entry };
}

export function installServer(fromScriptsDir, { home = machineHome(), kitVersion = null } = {}) {
  const paths = machinePaths(home);
  const version = sourceKitVersion(fromScriptsDir, kitVersion) ?? '0.0.0';
  const current = installedServer(home);
  if (current.installed && compareVersions(version, current.version ?? '0.0.0') <= 0) {
    return { action: 'kept', version: current.version ?? version };
  }
  rmSync(paths.serverTmp, { recursive: true, force: true });
  rmSync(paths.serverOld, { recursive: true, force: true });
  try {
    for (const file of serverFiles(fromScriptsDir)) {
      const target = join(paths.serverTmp, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(fromScriptsDir, file), target);
    }
    writeFileSync(join(paths.serverTmp, SERVER_META), canonicalJson({ kit_version: version }), 'utf8');
    const existed = existsSync(paths.server);
    if (existed) renameSync(paths.server, paths.serverOld);
    try {
      renameSync(paths.serverTmp, paths.server);
    } catch (error) {
      if (existed) renameSync(paths.serverOld, paths.server);
      throw error;
    }
    rmSync(paths.serverOld, { recursive: true, force: true });
  } catch (error) {
    rmSync(paths.serverTmp, { recursive: true, force: true });
    throw error;
  }
  writeMachineConfig(home, { server_version: version });
  return { action: current.installed ? 'upgraded' : 'installed', version };
}

export function removeServer(home = machineHome()) {
  const paths = machinePaths(home);
  const existed = existsSync(paths.mcpDir);
  rmSync(paths.mcpDir, { recursive: true, force: true });
  if (existsSync(paths.config)) writeMachineConfig(home, { server_version: undefined });
  return existed;
}

function normalizeEntry(entry) {
  if (typeof entry === 'string') return { path: entry };
  if (!isPlainObject(entry)) return null;
  const path = typeof entry.path === 'string' ? entry.path : entry.root;
  return typeof path === 'string' ? { ...entry, path } : null;
}

function readProjects(home) {
  const doc = readJson(machinePaths(home).projects);
  const list = Array.isArray(doc) ? doc : Array.isArray(doc?.projects) ? doc.projects : [];
  return list.map(normalizeEntry).filter((entry) => entry !== null);
}

export function knownProjects(home = machineHome()) {
  return readProjects(home).filter((entry) => isAbsolute(entry.path) && existsSync(join(entry.path, 'sdd', 'global.json')));
}

export function recordProject(repo, { home = machineHome(), now = new Date() } = {}) {
  let root;
  try {
    root = realpathSync(repo);
  } catch {
    return null;
  }
  const global = readJson(join(root, 'sdd', 'global.json'));
  const kit = readJson(join(root, 'sdd', 'kit.json'));
  if (!isPlainObject(global) || typeof kit?.kit_version !== 'string') return null;
  const entry = {
    name: typeof global.project === 'string' && global.project ? global.project : basename(root),
    path: root,
    kit_version: kit.kit_version,
    last_seen: now.toISOString(),
  };
  const others = readProjects(home).filter((item) => item.path !== root);
  writeAtomic(machinePaths(home).projects, canonicalJson({ projects: [...others, entry] }));
  return entry;
}
