import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withRepoLock } from './repo-lock';

let base: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'repo-lock-'));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

function tracked(log: string[], name: string, fail = false) {
  return async () => {
    log.push(`start ${name}`);
    await tick();
    log.push(`end ${name}`);
    if (fail) throw new Error(name);
    return name;
  };
}

describe('withRepoLock', () => {
  it('runs actions on the same real root one after the other, also through a symlink and after a failure', async () => {
    const link = path.join(os.tmpdir(), `repo-lock-link-${process.pid}`);
    rmSync(link, { force: true });
    symlinkSync(base, link);
    const log: string[] = [];
    const results = await Promise.allSettled([withRepoLock(base, tracked(log, 'a', true)), withRepoLock(link, tracked(log, 'b'))]);
    rmSync(link, { force: true });
    expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled']);
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('lets two different roots run at the same time', async () => {
    const other = mkdtempSync(path.join(os.tmpdir(), 'repo-lock-other-'));
    const log: string[] = [];
    await Promise.all([withRepoLock(base, tracked(log, 'a')), withRepoLock(other, tracked(log, 'b'))]);
    rmSync(other, { recursive: true, force: true });
    expect(log.slice(0, 2)).toEqual(['start a', 'start b']);
  });
});
