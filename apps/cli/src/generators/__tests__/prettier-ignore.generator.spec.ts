import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ensurePrettierIgnore, PRETTIER_IGNORE_COMMENT, PRETTIER_IGNORE_LINE } from '../prettier-ignore.generator.js';

describe('ensurePrettierIgnore', () => {
  let root: string;
  const ignorePath = () => join(root, '.prettierignore');
  const block = `${PRETTIER_IGNORE_COMMENT}\n${PRETTIER_IGNORE_LINE}\n`;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'prettier-ignore-'));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('does nothing in a repo that does not use prettier', async () => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ devDependencies: { eslint: '^9' } }));
    expect(await ensurePrettierIgnore(root)).toBe(false);
    expect(existsSync(ignorePath())).toBe(false);
  });

  it('does nothing without a package.json either', async () => {
    expect(await ensurePrettierIgnore(root)).toBe(false);
    expect(existsSync(ignorePath())).toBe(false);
  });

  it.each([
    ['devDependencies', { devDependencies: { prettier: '^3' } }],
    ['dependencies', { dependencies: { prettier: '^3' } }],
  ])('creates .prettierignore when prettier is in %s', async (_label, pkg) => {
    writeFileSync(join(root, 'package.json'), JSON.stringify(pkg));
    expect(await ensurePrettierIgnore(root)).toBe(true);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(block);
  });

  it.each(['.prettierrc', '.prettierrc.json', 'prettier.config.mjs'])('creates .prettierignore when %s exists', async (config) => {
    writeFileSync(join(root, config), '{}');
    expect(await ensurePrettierIgnore(root)).toBe(true);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(block);
  });

  it('appends to an existing .prettierignore keeping its content', async () => {
    writeFileSync(ignorePath(), 'dist\ncoverage');
    expect(await ensurePrettierIgnore(root)).toBe(true);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(`dist\ncoverage\n\n${block}`);
  });

  it('is idempotent', async () => {
    writeFileSync(ignorePath(), 'dist\n');
    await ensurePrettierIgnore(root);
    const once = readFileSync(ignorePath(), 'utf-8');
    expect(await ensurePrettierIgnore(root)).toBe(false);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(once);
  });

  it('respects a line the user already wrote', async () => {
    writeFileSync(ignorePath(), `${PRETTIER_IGNORE_LINE}\n`);
    expect(await ensurePrettierIgnore(root)).toBe(false);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(`${PRETTIER_IGNORE_LINE}\n`);
  });
  it('keeps CRLF line endings', async () => {
    writeFileSync(ignorePath(), 'dist\r\ncoverage\r\n');
    expect(await ensurePrettierIgnore(root)).toBe(true);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(`dist\r\ncoverage\r\n\r\n${PRETTIER_IGNORE_COMMENT}\r\n${PRETTIER_IGNORE_LINE}\r\n`);
  });

  it('inserts the block before a negation of sdd/ so the negation still wins', async () => {
    writeFileSync(ignorePath(), 'dist\n!sdd/specs/**/*.json\ncoverage\n');
    expect(await ensurePrettierIgnore(root)).toBe(true);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(`dist\n${block}\n!sdd/specs/**/*.json\ncoverage\n`);
  });

  it('leaves negations of other folders where they are and appends', async () => {
    writeFileSync(ignorePath(), 'build\n!build/keep.json\n');
    expect(await ensurePrettierIgnore(root)).toBe(true);
    expect(readFileSync(ignorePath(), 'utf-8')).toBe(`build\n!build/keep.json\n\n${block}`);
  });
});
