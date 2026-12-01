import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Format = { canonicalJson(doc: unknown): string; isCanonicalJson(text: string): boolean };
type Files = { listRegistryFiles(sddDir: string): string[] };

const libDir = resolve(__dirname, '../../../templates/sdd/scripts/lib');
let format: Format;
let files: Files;
let sdd: string;

beforeAll(async () => {
  format = (await import(pathToFileURL(join(libDir, 'registry-format.mjs')).href)) as Format;
  files = (await import(pathToFileURL(join(libDir, 'registry-files.mjs')).href)) as Files;
  sdd = mkdtempSync(join(tmpdir(), 'registry-files-'));
  mkdirSync(join(sdd, 'specs/spec-x/cycles/cycle-01'), { recursive: true });
  mkdirSync(join(sdd, 'specs/spec-x/cycles/notes'), { recursive: true });
  for (const rel of [
    'global.json', 'packs.json', 'pricing.json', 'tools.json', 'verify.json', 'kit.json', 'fixes.json', 'reservations.json',
    'specs/index.json', 'specs/spec-x/cycles/cycle-01/cycle.json', 'specs/spec-x/cycles/cycle-01/tasks.json',
    'specs/spec-x/cycles/notes/cycle.json',
  ]) writeFileSync(join(sdd, rel), '{}\n');
});

afterAll(() => rmSync(sdd, { recursive: true, force: true }));

describe('registry-format.mjs', () => {
  it('writes two-space JSON with a final LF', () => {
    expect(format.canonicalJson({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}\n');
  });

  it('recognizes canonical text, with or without a BOM', () => {
    expect(format.isCanonicalJson('{\n  "a": 1\n}\n')).toBe(true);
    expect(format.isCanonicalJson('﻿{\n  "a": 1\n}\n')).toBe(true);
  });

  it('rejects other layouts, missing newline, CRLF and invalid JSON', () => {
    expect(format.isCanonicalJson('{"a":1}\n')).toBe(false);
    expect(format.isCanonicalJson('{\n  "a": 1\n}')).toBe(false);
    expect(format.isCanonicalJson('{\r\n  "a": 1\r\n}\r\n')).toBe(false);
    expect(format.isCanonicalJson('{\n    "a": 1\n}\n')).toBe(false);
    expect(format.isCanonicalJson('{nope')).toBe(false);
  });
});

describe('registry-files.mjs', () => {
  it('lists the registries and skips kit configuration and non-cycle folders', () => {
    expect(files.listRegistryFiles(sdd).sort()).toEqual([
      'fixes.json',
      'global.json',
      'reservations.json',
      'specs/index.json',
      'specs/spec-x/cycles/cycle-01/cycle.json',
      'specs/spec-x/cycles/cycle-01/tasks.json',
    ]);
  });
});
