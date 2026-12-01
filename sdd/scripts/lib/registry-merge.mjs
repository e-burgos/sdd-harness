import { canonicalJson } from './registry-format.mjs';

const IDENTITY_KEYS = ['id', 'module', 'spec', 'name', 'path'];
const CONFLICT_OPEN = '<<<<<<< ours';
const CONFLICT_MIDDLE = '=======';
const CONFLICT_CLOSE = '>>>>>>> theirs';
const CONFLICT_TOKEN = /"__SDD_CONFLICT_(\d+)__"/;
const TABLE_ROW = /^\s*\|/;
const TABLE_SEPARATOR = /^\s*\|[\s:|-]+\|?\s*$/;
const TABLE_MARK = '\u0000TABLE:';
const CELL_SEPARATOR = ' · ';

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlain(a) && isPlain(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

function includesDeep(items, candidate) {
  return items.some((item) => deepEqual(item, candidate));
}

function uniqueDeep(items) {
  return items.reduce((kept, item) => (includesDeep(kept, item) ? kept : [...kept, item]), []);
}

function joinPath(path, key) {
  return path ? `${path}.${key}` : key;
}

function recordConflict(context, path, ours, theirs) {
  context.conflicts.push({ path: path || '$', ours, theirs });
  return `__SDD_CONFLICT_${context.conflicts.length - 1}__`;
}

function isUniqueStringKey(items, key) {
  const values = items.map((item) => item[key]);
  return values.every((value) => typeof value === 'string') && new Set(values).size === values.length;
}

function identityKeyOf(versions) {
  const items = versions.flat();
  if (items.length === 0 || !items.every(isPlain)) return null;
  return IDENTITY_KEYS.find((key) => versions.every((version) => isUniqueStringKey(version, key))) ?? null;
}

function indexBy(items, key) {
  return new Map(items.map((item) => [item[key], item]));
}

function mergeByIdentity(context, path, key, base, ours, theirs) {
  const baseIndex = indexBy(base, key);
  const oursIndex = indexBy(ours, key);
  const theirsIndex = indexBy(theirs, key);
  const ids = [...oursIndex.keys(), ...[...theirsIndex.keys()].filter((id) => !oursIndex.has(id))];
  return ids
    .map((id) => mergeValue(context, `${path}[${id}]`, baseIndex.get(id), oursIndex.get(id), theirsIndex.get(id)))
    .filter((value) => value !== undefined);
}

function unionArrays(base, ours, theirs) {
  const kept = ours.filter((item) => !includesDeep(base, item) || includesDeep(theirs, item));
  const added = theirs.filter((item) => !includesDeep(base, item));
  return uniqueDeep([...kept, ...added]);
}

function mergeArrays(context, path, base, ours, theirs) {
  const key = identityKeyOf([base, ours, theirs]);
  return key ? mergeByIdentity(context, path, key, base, ours, theirs) : unionArrays(base, ours, theirs);
}

function mergeObjects(context, path, base, ours, theirs) {
  const keys = [...Object.keys(ours), ...Object.keys(theirs).filter((key) => !Object.hasOwn(ours, key))];
  const merged = {};
  for (const key of keys) {
    const value = mergeValue(context, joinPath(path, key), base[key], ours[key], theirs[key]);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

function mergeValue(context, path, base, ours, theirs) {
  if (deepEqual(ours, theirs)) return ours;
  if (deepEqual(base, ours)) return theirs;
  if (deepEqual(base, theirs)) return ours;
  if (isPlain(ours) && isPlain(theirs)) return mergeObjects(context, path, isPlain(base) ? base : {}, ours, theirs);
  if (Array.isArray(ours) && Array.isArray(theirs)) {
    return mergeArrays(context, path, Array.isArray(base) ? base : [], ours, theirs);
  }
  return recordConflict(context, path, ours, theirs);
}

export function mergeJson(base, ours, theirs) {
  const context = { conflicts: [] };
  const doc = mergeValue(context, '', base, ours, theirs);
  return { doc, conflicts: context.conflicts };
}

function sideLines(prefix, value, suffix, indent) {
  if (value === undefined) return [`${prefix}(deleted)${suffix}`];
  const lines = JSON.stringify(value, null, 2)
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${indent}${line}`));
  lines[0] = `${prefix}${lines[0]}`;
  lines[lines.length - 1] += suffix;
  return lines;
}

function renderConflictLine(line, conflicts) {
  const match = CONFLICT_TOKEN.exec(line);
  if (!match) return [line];
  const { ours, theirs } = conflicts[Number(match[1])];
  const prefix = line.slice(0, match.index);
  const suffix = line.slice(match.index + match[0].length);
  const indent = /^\s*/.exec(line)[0];
  return [
    CONFLICT_OPEN,
    ...sideLines(prefix, ours, suffix, indent),
    CONFLICT_MIDDLE,
    ...sideLines(prefix, theirs, suffix, indent),
    CONFLICT_CLOSE,
  ];
}

export function renderJsonWithConflicts(doc, conflicts = []) {
  const text = canonicalJson(doc);
  if (conflicts.length === 0) return text;
  return text
    .split('\n')
    .flatMap((line) => renderConflictLine(line, conflicts))
    .join('\n');
}

function splitCells(line) {
  const body = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return body.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function parseTable(lines) {
  const hasSeparator = lines.length > 1 && TABLE_SEPARATOR.test(lines[1]);
  const rowLines = lines.slice(hasSeparator ? 2 : 1);
  const occurrences = new Map();
  const rows = rowLines.map((line) => {
    const cells = splitCells(line);
    const seen = occurrences.get(cells[0]) ?? 0;
    occurrences.set(cells[0], seen + 1);
    return { key: seen === 0 ? cells[0] : `${cells[0]}#${seen}`, line, cells };
  });
  return {
    header: splitCells(lines[0]).join('|'),
    headerLine: lines[0],
    separatorLine: hasSeparator ? lines[1] : null,
    rows,
  };
}

function parseDocument(text) {
  const lines = text.split('\n');
  const skeleton = [];
  const tables = new Map();
  const occurrences = new Map();
  let index = 0;
  while (index < lines.length) {
    if (!TABLE_ROW.test(lines[index])) {
      skeleton.push(lines[index]);
      index += 1;
      continue;
    }
    let end = index;
    while (end < lines.length && TABLE_ROW.test(lines[end])) end += 1;
    const table = parseTable(lines.slice(index, end));
    const seen = occurrences.get(table.header) ?? 0;
    occurrences.set(table.header, seen + 1);
    const key = `${table.header}#${seen}`;
    tables.set(key, table);
    skeleton.push(`${TABLE_MARK}${key}`);
    index = end;
  }
  return { skeleton, tables };
}

function pickSkeleton(base, ours, theirs) {
  const joined = (lines) => lines.join('\n');
  if (joined(ours) === joined(theirs)) return ours;
  if (joined(base) === joined(ours)) return theirs;
  if (joined(base) === joined(theirs)) return ours;
  return null;
}

function sameRow(a, b) {
  if (!a || !b) return !a && !b;
  return deepEqual(a.cells, b.cells);
}

function entriesOf(cell) {
  return cell ? cell.split(CELL_SEPARATOR).map((entry) => entry.trim()).filter(Boolean) : [];
}

function unionCell(base, ours, theirs) {
  const baseEntries = entriesOf(base);
  const theirsEntries = entriesOf(theirs);
  const kept = entriesOf(ours).filter((entry) => !baseEntries.includes(entry) || theirsEntries.includes(entry));
  const added = theirsEntries.filter((entry) => !baseEntries.includes(entry));
  return [...new Set([...kept, ...added])].join(CELL_SEPARATOR);
}

function mergeCell(base, ours, theirs) {
  if (ours === theirs) return ours;
  if (base === ours) return theirs;
  if (base === theirs) return ours;
  const hasList = [base, ours, theirs].some((cell) => (cell ?? '').includes(CELL_SEPARATOR));
  return hasList ? unionCell(base, ours, theirs) : null;
}

function mergeCells(base, ours, theirs) {
  if (ours.cells.length !== theirs.cells.length) return null;
  const cells = ours.cells.map((cell, index) => mergeCell(base?.cells[index], cell, theirs.cells[index]));
  return cells.includes(null) ? null : cells;
}

function renderRow(cells) {
  return `| ${cells.join(' | ')} |`;
}

function rowLines(row) {
  return row ? [row.line] : [];
}

function mergeRow(context, tableKey, rowKey, base, ours, theirs) {
  if (sameRow(ours, theirs)) return rowLines(ours);
  if (sameRow(base, ours)) return rowLines(theirs);
  if (sameRow(base, theirs)) return rowLines(ours);
  const cells = ours && theirs ? mergeCells(base, ours, theirs) : null;
  if (cells) return [renderRow(cells)];
  context.conflicts.push({ path: `${tableKey}/${rowKey}`, ours: ours?.line, theirs: theirs?.line });
  return [CONFLICT_OPEN, ...rowLines(ours), CONFLICT_MIDDLE, ...rowLines(theirs), CONFLICT_CLOSE];
}

function rowsByKey(table) {
  return new Map((table?.rows ?? []).map((row) => [row.key, row]));
}

function mergeTable(context, tableKey, base, ours, theirs) {
  const lead = ours ?? theirs ?? base;
  const baseRows = rowsByKey(base);
  const oursRows = rowsByKey(ours);
  const theirsRows = rowsByKey(theirs);
  const keys = [...oursRows.keys(), ...[...theirsRows.keys()].filter((key) => !oursRows.has(key))];
  const body = keys.flatMap((key) =>
    mergeRow(context, tableKey, key, baseRows.get(key), oursRows.get(key), theirsRows.get(key)),
  );
  return [lead.headerLine, ...(lead.separatorLine ? [lead.separatorLine] : []), ...body];
}

export function mergeConstitution(baseText, oursText, theirsText) {
  const base = parseDocument(baseText);
  const ours = parseDocument(oursText);
  const theirs = parseDocument(theirsText);
  const skeleton = pickSkeleton(base.skeleton, ours.skeleton, theirs.skeleton);
  if (!skeleton) return { text: oursText, conflicts: [], fallback: true };
  const context = { conflicts: [] };
  const lines = skeleton.flatMap((line) => {
    if (!line.startsWith(TABLE_MARK)) return [line];
    const key = line.slice(TABLE_MARK.length);
    return mergeTable(context, key, base.tables.get(key), ours.tables.get(key), theirs.tables.get(key));
  });
  return { text: lines.join('\n'), conflicts: context.conflicts, fallback: false };
}
