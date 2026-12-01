import { execFile } from 'node:child_process';
import { join } from 'node:path';

export const DEFAULT_TIMEOUT_SECONDS = 120;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

function settle(error, stdout, stderr) {
  const base = { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
  if (!error) return { ...base, exitCode: 0, failure: null };
  if (typeof error.code === 'number') return { ...base, exitCode: error.code, failure: null };
  if (error.killed || error.signal) return { ...base, exitCode: null, failure: 'timed out and was stopped' };
  return { ...base, exitCode: null, failure: error.message };
}

export function runProcess(file, argv, { cwd, timeoutSeconds = DEFAULT_TIMEOUT_SECONDS, env = process.env } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        argv,
        {
          cwd,
          env: { ...env, NO_COLOR: '1' },
          timeout: timeoutSeconds * 1000,
          maxBuffer: MAX_BUFFER_BYTES,
          windowsHide: true,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => resolve(settle(error, stdout, stderr)),
      );
    } catch (error) {
      resolve({ stdout: '', stderr: '', exitCode: null, failure: error.message });
    }
  });
}

export const kitScriptPath = (root, script) => join(root, 'sdd', 'scripts', script);

export const runKitScript = (root, script, argv, options = {}) =>
  runProcess(process.execPath, [kitScriptPath(root, script), ...argv], { cwd: root, ...options });

export const runGit = (root, argv, options = {}) => runProcess('git', ['-C', root, ...argv], { cwd: root, ...options });
