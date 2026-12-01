import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const GIT_TIMEOUT_MS = 5_000;
const WORKTREE_LINE = /^worktree (.+)$/gm;

export function realPathOf(target: string): string {
  const absolute = path.resolve(target);
  try {
    return realpathSync(absolute);
  } catch {
    const parent = path.dirname(absolute);
    return parent === absolute ? absolute : path.join(realPathOf(parent), path.basename(absolute));
  }
}

export type WorktreeLister = () => Promise<string[]>;

export const worktreesOfPorcelain = (porcelain: string): string[] => [...porcelain.matchAll(WORKTREE_LINE)].map((match) => match[1]!.trim());

const gitWorktreeList = (root: string): Promise<string> =>
  new Promise((resolve) => {
    execFile('git', ['worktree', 'list', '--porcelain'], { cwd: root, timeout: GIT_TIMEOUT_MS, encoding: 'utf8', windowsHide: true }, (error, stdout) =>
      resolve(error ? '' : stdout),
    );
  });

export function createWorktreeLister(root: string, list: (root: string) => Promise<string> = gitWorktreeList): WorktreeLister {
  return async () => [...new Set([root, ...worktreesOfPorcelain(await list(root))].map(realPathOf))];
}
