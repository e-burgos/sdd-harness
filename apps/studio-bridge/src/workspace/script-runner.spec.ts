import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalogTimeoutMs, createScriptRunner, SCRIPT_TIMEOUT_MS } from './script-runner';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'script-runner-'));
  await mkdir(path.join(root, 'sdd', 'scripts'), { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const writeCatalog = (commands: unknown[]) => writeFile(path.join(root, 'sdd', 'commands.json'), JSON.stringify({ commands }));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('catalogTimeoutMs', () => {
  it('takes timeout_seconds of the command whose script and prefix match the call', async () => {
    await writeCatalog([
      { name: 'fix_open', script: 'sdd-fix.mjs' },
      { name: 'fix_close', script: 'sdd-fix.mjs', prefix: ['close'], timeout_seconds: 600 },
      { name: 'validate', script: 'validate-sdd.mjs', timeout_seconds: 300 },
    ]);
    expect(catalogTimeoutMs(root, 'sdd-fix', ['close', 'FIX-a-001', '--json'])).toBe(600_000);
    expect(catalogTimeoutMs(root, 'sdd-fix', ['-', 'title'])).toBeNull();
    expect(catalogTimeoutMs(root, 'validate-sdd', [])).toBe(300_000);
    expect(catalogTimeoutMs(root, 'sdd-mcp-setup', ['--status'])).toBeNull();
  });

  it('answers null without a readable catalog, so the runner falls back to the default', async () => {
    expect(catalogTimeoutMs(root, 'sdd-fix', ['close'])).toBeNull();
    await writeFile(path.join(root, 'sdd', 'commands.json'), '{');
    expect(catalogTimeoutMs(root, 'sdd-fix', ['close'])).toBeNull();
    expect(SCRIPT_TIMEOUT_MS).toBe(60_000);
  });
});

describe('createScriptRunner', () => {
  it('runs the script and returns its exit code and output', async () => {
    await writeFile(path.join(root, 'sdd', 'scripts', 'echo.mjs'), "console.log(process.argv.slice(2).join(' ')); process.exit(3);");
    expect(await createScriptRunner(root)('echo', ['--a=b'])).toEqual({ code: 3, stdout: '--a=b\n', stderr: '' });
  });

  it('on timeout kills the whole process tree and says the command may have been applied', async () => {
    const marker = path.join(root, 'grandchild.mark');
    const grandchild = `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x'), 1200)`;
    await writeFile(
      path.join(root, 'sdd', 'scripts', 'slow.mjs'),
      `import { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' });\nsetInterval(() => undefined, 1000);\n`,
    );
    await expect(createScriptRunner(root, 300)('slow', [])).rejects.toMatchObject({ code: 'internal', message: expect.stringContaining('may have been applied') });
    await sleep(1800);
    expect(existsSync(marker)).toBe(false);
  });
});
