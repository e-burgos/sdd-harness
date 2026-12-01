import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_TARGETS, containerState, planRemove, planUpsert, readMcpConfig, writeMcpConfig } from '../mcp-config.mjs';

export const SDD_MCP_SERVER_NAME = 'sdd';
export const SDD_MCP_SCRIPT = 'sdd/scripts/sdd-mcp.mjs';

export function kitSddEntry(target) {
  const entry = { command: 'node', args: [SDD_MCP_SCRIPT] };
  const wantsType = MCP_TARGETS.find((item) => item.file === target)?.stdioType === true;
  return wantsType ? { type: 'stdio', ...entry } : entry;
}

export function isKitSddEntry(entry) {
  if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.args)) return false;
  return entry.command === 'node' && entry.args.some((arg) => arg === SDD_MCP_SCRIPT);
}

export function readToolsDocument(root) {
  const path = join(root, 'sdd', 'tools.json');
  if (!existsSync(path)) return { state: 'missing', doc: null };
  try {
    return { state: 'ok', doc: JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')) };
  } catch {
    return { state: 'broken', doc: null };
  }
}

export function sddMcpEnabled(tools) {
  return tools?.sdd_mcp?.enabled !== false;
}

const pathOf = (root, target) => join(root, ...target.file.split('/'));

function stateOf(root, target) {
  const config = readMcpConfig(pathOf(root, target));
  if (config.state === 'missing') return 'no-file';
  if (config.state === 'broken') return 'broken';
  const container = containerState(config.doc, target.container);
  if (container === 'invalid') return 'invalid-container';
  if (container === 'absent' || !Object.hasOwn(config.doc[target.container], SDD_MCP_SERVER_NAME)) return 'missing';
  return isKitSddEntry(config.doc[target.container][SDD_MCP_SERVER_NAME]) ? 'registered' : 'custom';
}

export function registrationStates(root) {
  return Object.fromEntries(MCP_TARGETS.map((target) => [target.file, stateOf(root, target)]));
}

function applyToTarget(root, target, enabled) {
  const file = pathOf(root, target);
  const config = readMcpConfig(file);
  if (config.state === 'broken') return { outcome: 'broken', reason: config.reason };
  const doc = config.state === 'ok' ? config.doc : {};
  if (!enabled && config.state === 'missing') return { outcome: 'absent' };
  const plan = enabled
    ? planUpsert(doc, target.container, SDD_MCP_SERVER_NAME, kitSddEntry(target.file), isKitSddEntry)
    : planRemove(doc, target.container, SDD_MCP_SERVER_NAME, isKitSddEntry);
  if (['created', 'updated', 'removed'].includes(plan.outcome)) writeMcpConfig(file, plan.doc);
  return { outcome: plan.outcome };
}

export function applyRegistration(root, enabled) {
  return Object.fromEntries(MCP_TARGETS.map((target) => [target.file, applyToTarget(root, target, enabled)]));
}
