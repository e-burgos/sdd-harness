#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { canonicalJson, isCanonicalJson } from './lib/registry-format.mjs';
import { listRegistryFiles } from './lib/registry-files.mjs';

const SDD = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

const USAGE = `Usage: pnpm sdd:format [--check] [--json]

  Rewrites the SDD registries in the canonical format: JSON.stringify(doc, null, 2) plus a final
  newline, LF line endings. Content never changes, only layout.
  Covered: sdd/{global,api,components,schema,fixes,tasks,catalog,reservations}.json,
  sdd/specs/index.json and every cycle.json / tasks.json under sdd/specs/*/cycles/.
  Not covered (kit or dev configuration): packs, pricing, tools, verify and kit.json.
  --check     only reports the files out of format and exits 1 if there are any (writes nothing)
  --json      structured output for agents

Exits 0 when every registry is canonical (or was rewritten), 1 when --check finds files out of
format or a registry does not parse.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}
const check = args.includes('--check');
const json = args.includes('--json');

function readText(rel) {
  return readFileSync(join(SDD, rel), 'utf8');
}

function parses(text) {
  try {
    JSON.parse(text.replace(/^﻿/, ''));
    return true;
  } catch {
    return false;
  }
}

function rewrite(rel, text) {
  writeFileSync(join(SDD, rel), canonicalJson(JSON.parse(text.replace(/^﻿/, ''))));
}

const unparseable = [];
const outOfFormat = [];
for (const rel of listRegistryFiles(SDD)) {
  const text = readText(rel);
  if (!parses(text)) unparseable.push(rel);
  else if (!isCanonicalJson(text)) outOfFormat.push(rel);
}

if (!check) for (const rel of outOfFormat) rewrite(rel, readText(rel));

const result = { mode: check ? 'check' : 'write', out_of_format: outOfFormat, unparseable };
const failed = unparseable.length > 0 || (check && outOfFormat.length > 0);

if (json) console.log(JSON.stringify(result, null, 2));
else {
  const verb = check ? 'out of format' : 'rewritten';
  for (const rel of outOfFormat) console.log(`  ${verb}: sdd/${rel}`);
  for (const rel of unparseable) console.error(`  invalid JSON: sdd/${rel}`);
  if (!outOfFormat.length && !unparseable.length) console.log('[sdd-format] every registry is already canonical');
  else if (check && outOfFormat.length) console.log(`[sdd-format] ${outOfFormat.length} file(s) out of format — run pnpm sdd:format`);
  else if (outOfFormat.length) console.log(`[sdd-format] ${outOfFormat.length} file(s) rewritten`);
}
process.exit(failed ? 1 : 0);
