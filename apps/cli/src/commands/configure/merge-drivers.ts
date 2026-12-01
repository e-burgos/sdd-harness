import { defineCommand } from 'citty';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { logger } from '../../utils/logger.js';
import { exec } from '../../utils/exec.js';

const MERGE_SCRIPT = 'sdd/scripts/sdd-merge.mjs';

export const configureMergeDriversCommand = defineCommand({
  meta: {
    name: 'merge-drivers',
    description: 'Register the git merge drivers that merge the sdd/ registries by identity',
  },
  args: {
    cwd: {
      type: 'string',
      description: 'Workspace root (defaults to the current directory)',
    },
  },
  run({ args }) {
    const cwd = resolve(args.cwd ?? process.cwd());
    if (!existsSync(resolve(cwd, MERGE_SCRIPT))) {
      logger.error(`${MERGE_SCRIPT} not found in ${cwd}. Run \`harness update sdd\` to bring the kit up to date.`);
      process.exitCode = 1;
      return;
    }
    exec(`node ${MERGE_SCRIPT} install`, { cwd });
  },
});
