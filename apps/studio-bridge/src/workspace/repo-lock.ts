import { realpathSync } from 'node:fs';
import path from 'node:path';

const tails = new Map<string, Promise<void>>();

export function repoLockKey(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return path.resolve(root);
  }
}

export function withRepoLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const key = repoLockKey(root);
  const previous = tails.get(key) ?? Promise.resolve();
  const run = previous.then(action);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}
