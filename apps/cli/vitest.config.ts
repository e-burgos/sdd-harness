import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

const SANDBOX_USER_HOME = join(tmpdir(), 'sdd-harness-vitest-user-home');
mkdirSync(SANDBOX_USER_HOME, { recursive: true });

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    testTimeout: 30000,
    // Hooks that generate a full kit (e.g. update.generator beforeEach) exceed vitest's 10s default on
    // Windows runners; a timed-out hook leaves the generator writing while afterEach removes the dir.
    hookTimeout: 30000,
    // setup-agents runs setup-rtk.mjs for real in the integration suites: never download
    // the rtk binary from a test (rtk.integration.spec.ts unsets this for its own server).
    // The same goes for the MCP install: no spec may touch the real ~/.sdd-harness or the user-level
    // configs of the agents; the specs that exercise it point these variables at their own tmpdir.
    env: {
      SDD_RTK_SKIP_INSTALL: '1',
      SDD_USER_HOME: SANDBOX_USER_HOME,
      SDD_HARNESS_HOME: join(SANDBOX_USER_HOME, '.sdd-harness'),
    },
  },
});
