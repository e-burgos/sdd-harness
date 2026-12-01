import fs from 'fs-extra';
import { resolve } from 'node:path';

export const PRETTIER_IGNORE_LINE = 'sdd/**/*.json';
export const PRETTIER_IGNORE_COMMENT =
  '# SDD kit registries: canonical format checked by pnpm sdd:validate';

const PRETTIER_CONFIG_RE = /^(\.prettierrc(\..+)?|prettier\.config\..+)$/;

async function declaresPrettier(root: string): Promise<boolean> {
  const pkg = await fs.readJSON(resolve(root, 'package.json')).catch(() => null);
  return Boolean(pkg?.dependencies?.prettier ?? pkg?.devDependencies?.prettier);
}

async function hasPrettierConfig(root: string): Promise<boolean> {
  const entries = await fs.readdir(root).catch(() => [] as string[]);
  return entries.some((entry) => PRETTIER_CONFIG_RE.test(entry));
}

async function usesPrettier(root: string): Promise<boolean> {
  if (await fs.pathExists(resolve(root, '.prettierignore'))) return true;
  return (await declaresPrettier(root)) || (await hasPrettierConfig(root));
}

function alreadyIgnored(content: string): boolean {
  return content.split(/\r?\n/).some((line) => line.trim() === PRETTIER_IGNORE_LINE);
}

const SDD_NEGATION_RE = /^!\/?(?:\*\*\/)?sdd(?:\/|$)/;

const eolOf = (content: string): string => (content.includes('\r\n') ? '\r\n' : '\n');

function appendBlock(current: string, eol: string): string {
  const block = `${PRETTIER_IGNORE_COMMENT}${eol}${PRETTIER_IGNORE_LINE}${eol}`;
  if (current === '') return block;
  const separator = current.endsWith('\n') ? '' : eol;
  return `${current}${separator}${eol}${block}`;
}

function withKitBlock(current: string): string {
  const eol = eolOf(current);
  const lines = current.split(/\r?\n/);
  const negation = lines.findIndex((line) => SDD_NEGATION_RE.test(line.trim()));
  if (negation === -1) return appendBlock(current, eol);
  const block = [PRETTIER_IGNORE_COMMENT, PRETTIER_IGNORE_LINE, ''];
  return [...lines.slice(0, negation), ...block, ...lines.slice(negation)].join(eol);
}

export async function ensurePrettierIgnore(root: string): Promise<boolean> {
  if (!(await usesPrettier(root))) return false;
  const path = resolve(root, '.prettierignore');
  const current = (await fs.pathExists(path)) ? await fs.readFile(path, 'utf-8') : '';
  if (alreadyIgnored(current)) return false;
  await fs.writeFile(path, withKitBlock(current), 'utf-8');
  return true;
}
