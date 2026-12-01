import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorktreeLister, realPathOf, worktreesOfPorcelain } from './worktrees';

let base: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'worktrees-'));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('worktrees', () => {
  it('reads the worktree paths of git worktree list --porcelain', () => {
    expect(worktreesOfPorcelain('worktree /a\nHEAD x\nbranch refs/heads/main\n\nworktree /b c\nHEAD y\n')).toEqual(['/a', '/b c']);
  });

  it('always includes the real root and resolves a missing path through its existing parent', async () => {
    const lister = createWorktreeLister(base, async () => `worktree ${base}\n\nworktree ${path.join(base, 'wt')}\n`);
    expect(await lister()).toEqual([realpathSync(base), path.join(realpathSync(base), 'wt')]);
    expect(await createWorktreeLister(base, async () => '')()).toEqual([realpathSync(base)]);
    expect(realPathOf(path.join(base, 'no', 'such'))).toBe(path.join(realpathSync(base), 'no', 'such'));
  });
});
