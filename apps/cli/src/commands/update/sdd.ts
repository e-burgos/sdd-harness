import { defineCommand } from 'citty';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { logger } from '../../utils/logger.js';
import { warnIfNxRootMismatch } from '../../utils/env.js';
import { updateSDD, type SplitProjectResult } from '../../generators/update.generator.js';
import { HARNESS_CORE_SINCE, readManifest } from '../../generators/kit-manifest.js';
import { MIGRATION_MAX_LISTED } from '../../generators/kit-migrations.js';
import { offerMcpInstall } from '../../utils/mcp-machine.js';
import { version } from '../../version.js';

function describeSplit(entry: SplitProjectResult): string {
  if (entry.hadAbsorbed && (entry.outcome === 'kept' || entry.outcome === 'kept-new')) {
    const moved = entry.movedBytes
      ? `moved ${entry.movedBytes} bytes to project.md`
      : 'already in project.md';
    const merge =
      entry.outcome === 'kept-new'
        ? 'merging the .new is what makes agents read project.md again'
        : 'adopting the kit core is what makes agents read project.md again';
    return `your edited core was kept and the absorbed text is out of it (${moved}); ${merge}`;
  }
  const moved = entry.movedBytes
    ? `moved ${entry.movedBytes} bytes to project.md`
    : entry.hadAbsorbed
      ? 'already in project.md'
      : '';
  const outcome = {
    moved: 'replaced by the kit core',
    replaced: 'replaced by the kit core',
    'kept-new': 'kept as is, the kit core is next to it as .new',
    kept: 'kept as is',
    nothing: 'nothing to do',
  }[entry.outcome];
  return moved ? `${moved}; ${outcome}` : outcome;
}

export const updateSddCommand = defineCommand({
  meta: {
    name: 'sdd',
    description:
      'Update the installed SDD kit to the version bundled with this CLI, preserving all project data',
  },
  args: {
    yes: {
      type: 'boolean',
      alias: 'y',
      description: 'Skip confirmation prompts',
      default: false,
    },
    'split-project': {
      type: 'boolean',
      description:
        'Move your own instructions out of sdd/dual-harness/{CLAUDE,AGENTS,GEMINI}.md into sdd/dual-harness/project.md and adopt the kit core',
      default: false,
    },
  },
  async run({ args }) {
    warnIfNxRootMismatch();
    p.intro(pc.bgCyan(pc.black(' harness update sdd ')));

    const cwd = process.cwd();
    if (!existsSync(resolve(cwd, 'sdd/global.json'))) {
      logger.error(
        'No SDD installation found. Run `harness configure sdd` (or `harness init`) first.',
      );
      process.exit(1);
    }

    const manifest = await readManifest(resolve(cwd, 'sdd'));
    if (manifest) {
      p.log.info(
        `Installed kit: v${manifest.kit_version} (${manifest.installed_at}) → updating to v${version}`,
      );
    } else if (!args.yes) {
      p.log.warn(
        'This installation has no kit manifest (installed with an older CLI). Conservative mode:\n' +
          '  · pure kit dirs (agents, skills, prompts, schemas, docs, scripts, templates) get replaced\n' +
          '  · dual-harness and global constitution/context_prompt are NEVER touched\n' +
          '  · your data (specs, cycles, fixes, contexts, registries) is never touched\n' +
          '  · a manifest is written so the next update is surgical',
      );
      const confirm = await p.confirm({
        message: 'Continue with the conservative update?',
        initialValue: true,
      });
      if (!confirm || p.isCancel(confirm)) {
        p.cancel('Operation cancelled.');
        process.exit(0);
      }
    }

    logger.step('Updating SDD kit...');

    try {
      const report = await updateSDD(cwd, { splitProject: args['split-project'] });

      if (report.updated.length) {
        logger.success(`Updated ${report.updated.length} kit file(s)`);
      }
      if (report.added.length) {
        logger.success(`Added ${report.added.length} new kit file(s)`);
        for (const f of report.added) p.log.message(pc.dim(`  + sdd/${f}`));
      }
      if (report.removedStale.length) {
        logger.info(`Removed ${report.removedStale.length} stale kit file(s)`);
      }
      if (report.keptCustom.length) {
        logger.info(
          `Kept ${report.keptCustom.length} locally customized file(s) untouched`,
        );
      }
      if (report.conflicts.length) {
        logger.warn(
          `${report.conflicts.length} conflict(s) — your version was kept, the new one is next to it as *.new:`,
        );
        for (const f of report.conflicts) {
          p.log.message(pc.yellow(`  ~ sdd/${f}  →  sdd/${f}.new`));
        }
        p.log.message(
          pc.dim('  Merge manually and delete the .new files when done.'),
        );
      }
      if (
        !report.updated.length &&
        !report.added.length &&
        !report.conflicts.length &&
        !report.removedStale.length
      ) {
        logger.success('Kit already up to date — nothing to change.');
      }

      if (report.splitProject) {
        for (const entry of report.splitProject) {
          p.log.message(`  ${entry.file}: ${describeSplit(entry)}`);
        }
      } else if (report.absorbedInHarness.length) {
        logger.warn(
          `Your own instructions are still inside ${report.absorbedInHarness.map((f) => `sdd/${f}`).join(', ')}: run \`harness update sdd --split-project\` to move them to sdd/dual-harness/project.md.`,
        );
      }
      if (report.harnessCoreNotice) {
        logger.warn(
          `v${HARNESS_CORE_SINCE} — sdd/dual-harness/{CLAUDE,AGENTS,GEMINI}.md are now a core under 6 KB with on-demand rules. \`harness update sdd --split-project\` moves your own instructions to sdd/dual-harness/project.md and adopts the new core; \`pnpm sdd:verify --init\` seeds sdd/verify.json.`,
        );
      }

      // Va al final, después del resumen de archivos: es lo único del reporte que le
      // deja trabajo al dev, y el CHANGELOG solo no alcanzó para que se enterara a tiempo.
      for (const migration of report.migrations) {
        const total = migration.hits.reduce((sum, h) => sum + h.count, 0);
        logger.warn(
          `v${migration.since} — ${migration.summary}.\n` +
            `  ${total} occurrence(s) of the old form remain in ${migration.hits.length} file(s) the update does not touch (they are yours):`,
        );
        // Un solo mensaje: @clack separa cada log.message con su propia línea de canal,
        // y una lista de doce archivos en ese formato se vuelve ilegible.
        const listed = migration.hits
          .slice(0, MIGRATION_MAX_LISTED)
          .map((hit) => `  ~ ${hit.file}  (${hit.count})`);
        if (migration.hits.length > MIGRATION_MAX_LISTED) {
          listed.push(
            `  … and ${migration.hits.length - MIGRATION_MAX_LISTED} more`,
          );
        }
        p.log.message(
          pc.dim(`${listed.join('\n')}\n\n  ${migration.caveat}`),
        );
      }

      logger.success('Harness symlinks refreshed (setup:agents)');
      if (report.validateOk === true) {
        logger.success('sdd:validate OK');
      } else if (report.validateOk === false) {
        logger.warn(
          'sdd:validate reported problems — run `pnpm sdd:validate` to see the details. New schemas may require migrating existing registries.',
        );
      }
    } catch (err) {
      logger.error((err as Error).message);
      process.exit(1);
    }

    await offerMcpInstall({ cwd, interactive: Boolean(process.stdin.isTTY) && !args.yes });

    p.outro(pc.green('SDD kit updated.'));
  },
});
