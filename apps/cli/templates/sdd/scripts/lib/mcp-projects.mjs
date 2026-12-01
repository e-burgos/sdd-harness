import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

export const MACHINE_REGISTRY = ['.sdd-harness', 'projects.json'];
export const INVALID_PARAMS = -32602;

export class McpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

function canonical(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

export const isProjectRoot = (dir) => existsSync(join(dir, 'sdd', 'global.json')) && existsSync(join(dir, 'sdd', 'scripts'));

export function findProjectUp(start) {
  let current = canonical(start);
  for (;;) {
    if (isProjectRoot(current)) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function projectInfo(root) {
  const global = readJson(join(root, 'sdd', 'global.json'));
  const kit = readJson(join(root, 'sdd', 'kit.json'));
  return {
    name: typeof global?.project === 'string' && global.project ? global.project : basename(root),
    path: root,
    kit_version: typeof kit?.kit_version === 'string' ? kit.kit_version : null,
  };
}

function machineRoots(home) {
  const doc = readJson(join(home, ...MACHINE_REGISTRY));
  const entries = Array.isArray(doc) ? doc : Array.isArray(doc?.projects) ? doc.projects : [];
  return entries
    .map((entry) => (typeof entry === 'string' ? entry : (entry?.path ?? entry?.root)))
    .filter((path) => typeof path === 'string' && isAbsolute(path) && isProjectRoot(path))
    .map(canonical);
}

const unique = (roots) => [...new Set(roots)];

function describeKnown(infos) {
  return infos.length === 0 ? 'none' : infos.map((info) => `${info.name} (${info.path})`).join('; ');
}

export function createProjectResolver({ env = process.env, cwd = process.cwd(), serverRoot = null, home = homedir() } = {}) {
  const sessionRoots = () =>
    unique(
      [env.CLAUDE_PROJECT_DIR, env.GEMINI_PROJECT_DIR, cwd, serverRoot]
        .filter((dir) => typeof dir === 'string' && dir !== '')
        .map((dir) => findProjectUp(dir))
        .filter((root) => root !== null),
    );

  const known = () => {
    const session = sessionRoots();
    const machine = machineRoots(home).filter((root) => !session.includes(root));
    return [
      ...session.map((root) => ({ ...projectInfo(root), source: 'session' })),
      ...machine.map((root) => ({ ...projectInfo(root), source: 'machine' })),
    ];
  };

  const fromPath = (path) => {
    const root = findProjectUp(path);
    if (root === null) throw new McpError(INVALID_PARAMS, `"${path}" is not inside an SDD project (no sdd/global.json and sdd/scripts/). Known projects: ${describeKnown(known())}.`);
    return projectInfo(root);
  };

  const fromName = (name) => {
    const matches = known().filter((info) => info.name === name);
    if (matches.length === 1) return projectInfo(matches[0].path);
    const reason = matches.length === 0 ? `No known project is named "${name}"` : `Several projects are named "${name}"`;
    throw new McpError(INVALID_PARAMS, `${reason}. Known projects: ${describeKnown(known())}. Pass the absolute path as "project".`);
  };

  const sessionDefault = () => {
    const session = sessionRoots();
    if (session.length === 1) return projectInfo(session[0]);
    const reason = session.length === 0 ? 'No SDD project found for this session' : 'This session sees several SDD projects';
    throw new McpError(INVALID_PARAMS, `${reason}. Pass "project" (absolute path or name). Known projects: ${describeKnown(known())}.`);
  };

  return {
    list: known,
    sessionRoots,
    resolve: (project) => {
      if (project === undefined || project === null || project === '') return sessionDefault();
      return isAbsolute(project) ? fromPath(project) : fromName(project);
    },
    tryDefault: () => {
      const session = sessionRoots();
      return session.length === 1 ? projectInfo(session[0]) : null;
    },
  };
}
