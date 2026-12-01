import { resolve } from 'node:path';
import fs from 'fs-extra';
import { getTemplatesDir } from '../utils/fs.js';
import { exec } from '../utils/exec.js';
import { logger } from '../utils/logger.js';
import { hashContent, writeManifest } from './kit-manifest.js';
import { PUBLISHED_HARNESS_HASHES } from './harness-history.js';
import {
  ABSORBED_HEADING,
  PROJECT_MD_REL,
  fold,
  mergeIntoProjectMd,
  projectMdPath,
  readProjectMd,
} from './project-md.js';
import type { WorkspaceOptions } from './workspace.generator.js';
import type { AppSpec } from './app.generator.js';
import { ensurePrettierIgnore } from './prettier-ignore.generator.js';
import { describeAppStack, resolveMfeShell } from './app-types.js';

/**
 * Cómo se instala el kit según la forma del repo destino:
 * - layout 'nx':         monorepo Nx (apps/, libs/, tools/) — el modo clásico.
 * - layout 'standalone': una sola app con el código en la raíz del repo. Se
 *   registra como app lógica única `apps/<nombre>` en los registros SDD (los
 *   schemas exigen ese patrón y el validador nunca chequea que exista en
 *   disco), con su contexto en sdd/context/apps/<nombre>/.
 */
/** Perfil de trabajo del repo (sdd/global.json.profile). Ausente = team. */
export type SddProfile = 'team' | 'solo';

/** Los archivos de instrucciones de la raíz que el arnés dual enlaza a sdd/dual-harness/. */
export const ROOT_HARNESS_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'] as const;

export function parseProfile(raw: unknown): SddProfile | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (raw === 'team' || raw === 'solo') return raw;
  throw new Error(`Invalid profile "${String(raw)}" — expected team | solo`);
}

export interface SDDInstallConfig {
  layout?: 'nx' | 'standalone';
  /**
   * Si el repo usa Nx de verdad (nx.json / apps/). Default: layout === 'nx'. Un repo multi-app
   * sin Nx (`configure sdd --apps` sobre un repo cualquiera) usa layout 'nx' para los
   * registros pero no recibe .nxignore ni `monorepo.tool: "Nx"`.
   */
  nx?: boolean;
  /** Inyecta scripts sdd:* + setup:agents y ajv/ajv-formats en el package.json (lo crea si falta). */
  mergePackageJson?: boolean;
  /** Absorbe AGENTS.md/CLAUDE.md/GEMINI.md preexistentes dentro de sdd/dual-harness antes de symlink-ear. */
  absorbExistingHarness?: boolean;
}

/**
 * Instala el sistema SDD portable.
 *
 * El kit de templates/sdd/ se copia verbatim: sdd/global.json es el único
 * archivo que lleva nombre y descripción del proyecto (validate-sdd.mjs falla
 * si se filtran a cualquier otro archivo del kit), así que no hace falta
 * renderizar templates.
 */
export async function generateSDD(
  root: string,
  opts: WorkspaceOptions,
  install: SDDInstallConfig = {},
): Promise<void> {
  const layout = install.layout ?? 'nx';
  const usesNx = install.nx ?? layout === 'nx';
  const kitDir = resolve(getTemplatesDir(), 'sdd');
  const destDir = resolve(root, 'sdd');

  const previousHarness = install.absorbExistingHarness
    ? await readExistingHarnessFiles(root)
    : new Map<string, string>();
  const previousProjectMd = await readProjectMd(root);

  if (await fs.pathExists(destDir)) {
    await fs.remove(destDir);
  }
  await fs.copy(kitDir, destDir);
  // Baseline para `harness update sdd`: hash de cada archivo kit-owned tal
  // como se instaló — permite distinguir "modificado por el usuario" de
  // "cambiado por el kit" en futuros updates.
  await writeManifest(destDir);

  await writeGlobalJson(root, opts, layout, usesNx);

  for (const app of opts.apps) {
    await createSubprojectContext(root, 'apps', app.name, app.type, layout, app.path, app.tucuUi);
  }
  for (const lib of opts.libs) {
    await createSubprojectContext(root, 'libs', lib.name, lib.type, layout);
  }

  if (usesNx) {
    // sdd/templates trae blueprints con project.json; sin esto Nx los registra
    // como proyectos reales y CI explota por executors inexistentes.
    await fs.writeFile(resolve(root, '.nxignore'), 'sdd/templates\n', 'utf-8');
  }

  if (install.mergePackageJson) {
    await ensureHarnessPackageJson(root, opts.projectName);
    await ensurePrettierIgnore(root);
  }

  if (previousProjectMd !== null) {
    await fs.writeFile(projectMdPath(root), previousProjectMd, 'utf-8');
  }
  if (previousHarness.size) {
    await mergeIntoProjectMd(root, previousHarness);
    logger.info(
      `Existing ${[...previousHarness.keys()].join(', ')} content preserved inside ${PROJECT_MD_REL}`,
    );
  }
  await writeRootHarnessCopies(root);

  const linked = runSetupAgents(root);
  await ensureRootHarnessFiles(root, linked);
}

export const VERIFY_INIT_COMMAND = 'node sdd/scripts/sdd-verify.mjs --init';

export function seedVerifyEntries(root: string): void {
  try {
    const output = exec(VERIFY_INIT_COMMAND, { cwd: root, silent: true });
    for (const line of output.split('\n').filter(Boolean)) logger.info(`verify: ${line}`);
  } catch {
    logger.warn(
      'Could not seed sdd/verify.json automatically. Run `pnpm sdd:verify --init` in the workspace.',
    );
  }
}

/**
 * Registra una app, lib o tool en sdd/global.json (sección monorepo) y crea su
 * contexto de subproyecto. Usado por `harness add app` y `harness add tool` en
 * workspaces existentes. `monorepo.tools` es opcional en el schema: la clave se
 * crea recién cuando se registra la primera tool.
 */
export async function registerSubprojectInSDD(
  root: string,
  category: 'apps' | 'libs' | 'tools',
  name: string,
  type: string,
  shell?: string,
  tucuUi?: boolean,
): Promise<void> {
  const globalPath = resolve(root, 'sdd/global.json');
  if (await fs.pathExists(globalPath)) {
    const globalJson = await fs.readJSON(globalPath);
    if (typeof globalJson.monorepo[category] !== 'object') {
      globalJson.monorepo[category] = {};
    }
    globalJson.monorepo[category][name] =
      `${category}/${name} — ${type}${shell ? ` (shell: ${shell})` : ''}`;
    await fs.writeJSON(globalPath, globalJson, { spaces: 2 });
  }
  await createSubprojectContext(root, category, name, type, 'nx', undefined, tucuUi);
}

export async function pinMfeShellsInRegistry(
  root: string,
  mfes: ReadonlyArray<{ name: string; shell?: string }>,
): Promise<void> {
  const globalPath = resolve(root, 'sdd/global.json');
  if (!(await fs.pathExists(globalPath))) return;
  const globalJson = await fs.readJSON(globalPath);
  const registered: Record<string, unknown> = globalJson?.monorepo?.apps ?? {};
  let changed = false;
  for (const mfe of mfes) {
    const entry = registered[mfe.name];
    if (!mfe.shell || typeof entry !== 'string' || !/—\s*mfe\s*$/.test(entry)) continue;
    registered[mfe.name] = `${entry} (shell: ${mfe.shell})`;
    changed = true;
  }
  if (changed) await fs.writeJSON(globalPath, globalJson, { spaces: 2 });
}

/** `Mi_Proyecto` → `mi-proyecto`: npm rechaza mayúsculas y caracteres fuera de [a-z0-9._-]. */
export function toPackageName(projectName: string): string {
  return (
    projectName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-._]+|[-._]+$/g, '') || 'project'
  );
}

/**
 * Garantiza que el package.json raíz tenga los scripts del arnés SDD
 * (tomados del propio kit, para no duplicar valores) y las devDependencies
 * que el validador necesita. Crea un package.json mínimo si el repo no tiene
 * (repos Java/Python puros).
 */
export async function ensureHarnessPackageJson(
  root: string,
  projectName: string,
): Promise<void> {
  const pkgPath = resolve(root, 'package.json');
  const kitPkg = await fs.readJSON(
    resolve(getTemplatesDir(), 'sdd/templates/nx-workspace/package.json'),
  );

  const pkg = (await fs.pathExists(pkgPath))
    ? await fs.readJSON(pkgPath)
    : { name: toPackageName(projectName), version: '0.1.0', private: true };

  pkg.scripts = pkg.scripts ?? {};
  for (const [key, value] of Object.entries<string>(kitPkg.scripts)) {
    if (key === 'setup:agents' || key.startsWith('sdd:')) {
      pkg.scripts[key] = pkg.scripts[key] ?? value;
    }
  }
  // postinstall keeps rtk operational for whoever clones the repo (`pnpm install`
  // runs it). A project that already owns a postinstall keeps it untouched.
  if (kitPkg.scripts.postinstall && !pkg.scripts.postinstall) {
    pkg.scripts.postinstall = kitPkg.scripts.postinstall;
  }

  pkg.devDependencies = pkg.devDependencies ?? {};
  for (const dep of ['ajv', 'ajv-formats']) {
    pkg.devDependencies[dep] =
      pkg.devDependencies[dep] ?? kitPkg.devDependencies[dep];
  }

  await fs.writeJSON(pkgPath, pkg, { spaces: 2 });
}

// Firma estable de una copia del kit en la raíz: presentes en CLAUDE/AGENTS/GEMINI.md de todas
// las versiones desde v0.3.0.
const KIT_TITLE = '# Proyecto SDD';
const KIT_SIGNATURE = '## ⛔ SPEC GATE — REGLA GLOBAL INVIOLABLE';
const RULE_ZERO_MARKER = '<!-- regla-cero:start -->';
const PROJECT_IMPORT_LINE = '@sdd/dual-harness/project.md';

function currentKitHarnessHashes(): Set<string> {
  const hashes = new Set<string>();
  for (const file of ROOT_HARNESS_FILES) {
    const path = resolve(getTemplatesDir(), 'sdd/dual-harness', file);
    if (fs.pathExistsSync(path)) hashes.add(hashContent(fs.readFileSync(path)));
  }
  return hashes;
}

function looksLikeKitCopy(content: string): boolean {
  if (content.includes(RULE_ZERO_MARKER)) return true;
  if (content.includes(KIT_TITLE) && content.includes(KIT_SIGNATURE)) return true;
  const hash = hashContent(Buffer.from(content, 'utf-8'));
  if (currentKitHarnessHashes().has(hash)) return true;
  return Object.values(PUBLISHED_HARNESS_HASHES).some((list) => list.includes(hash));
}

function textAfterProjectImport(own: string): string | null {
  const idx = own.lastIndexOf(PROJECT_IMPORT_LINE);
  if (idx === -1) return null;
  return own.slice(idx + PROJECT_IMPORT_LINE.length).trim();
}

/**
 * Qué instrucciones previas del repo hay que conservar dentro de sdd/dual-harness/:
 * - un AGENTS.md/CLAUDE.md/GEMINI.md REAL en la raíz (repo sin SDD) → se lee y se deja donde
 *   está: después de absorberlo, writeRootHarnessCopies lo sobreescribe con el contenido final
 *   del dual-harness y setup-agents lo reconoce como copia del kit y lo reemplaza por el link.
 *   Hasta v0.14.1 se borraba acá, y cualquier fallo entre este punto y el link (un package.json
 *   inválido, un EPERM, el propio setup-agents) dejaba el repo sin archivos de instrucciones;
 * - una copia idéntica al dual-harness anterior (lo que dejó un link fallido) no es texto del
 *   equipo: no se absorbe, o el kit se anidaría dentro de sí mismo en cada configure;
 * - lo que una instalación anterior ya había absorbido en sdd/dual-harness/<file> (la raíz
 *   es un symlink) → se rescata ANTES de que el reset borre sdd/. Hasta v0.11.0 un segundo
 *   `configure sdd` perdía ese texto sin aviso.
 */
async function readExistingHarnessFiles(
  root: string,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const file of ROOT_HARNESS_FILES) {
    const parts: string[] = [];
    let rescued: string | null = null;

    const previous = resolve(root, 'sdd/dual-harness', file);
    if (await fs.pathExists(previous)) {
      const content = await fs.readFile(previous, 'utf-8');
      const idx = content.indexOf(ABSORBED_HEADING);
      if (idx !== -1) {
        const absorbed = content.slice(idx + ABSORBED_HEADING.length).trim();
        if (absorbed) {
          parts.push(absorbed);
          rescued = absorbed;
        }
      }
    }

    const path = resolve(root, file);
    if (await fs.pathExists(path)) {
      const stat = await fs.lstat(path);
      if (!stat.isSymbolicLink()) {
        const content = await fs.readFile(path, 'utf-8');
        const previousContent = (await fs.pathExists(previous))
          ? await fs.readFile(previous, 'utf-8')
          : null;
        const own = teamContribution(content, previousContent, rescued);
        if (own) parts.push(own);
      }
    }

    if (parts.length) found.set(file, parts.join('\n\n'));
  }
  return found;
}

/**
 * Qué parte de un archivo de instrucciones de la raíz es realmente del equipo.
 *
 * La raíz puede tener, además de un archivo propio: la copia que dejó un link fallido (idéntica
 * al dual-harness), esa copia con ediciones encima, o — en un checkout con core.symlinks=false —
 * el symlink degradado, que es un archivo de texto con la ruta destino adentro. Absorber
 * cualquiera de las tres como "instrucciones previas" mete el kit dentro de sí mismo.
 *
 * Devuelve null si no hay nada del equipo que conservar.
 */
export function teamContribution(
  content: string,
  kitContent: string | null,
  alreadyAbsorbed: string | null = null,
): string | null {
  const own = fold(content);
  if (!own) return null;

  // Symlink degradado: una sola línea que apunta a sdd/ (lo que escribe Git sin core.symlinks),
  // con o sin "./" delante.
  if (/^(\.[/\\])?(\.\.[/\\])*sdd[/\\][^\s]+$/.test(own)) return null;

  if (kitContent !== null) {
    const kit = fold(kitContent);
    if (own === kit) return null;
    // La copia del kit editada al final: conservar sólo lo agregado después del kit.
    if (own.startsWith(kit)) {
      const tail = own.slice(kit.length).trim();
      return tail || null;
    }
  }

  // Texto que ya está absorbido en el dual-harness anterior (la raíz es una copia del kit que
  // incluye ese mismo tramo): no se agrega dos veces.
  const idx = own.indexOf(ABSORBED_HEADING);
  const isKit = looksLikeKitCopy(content);
  if (idx !== -1) {
    const tail = own.slice(idx + ABSORBED_HEADING.length).trim();
    if (isKit) {
      logger.warn(
        'Se encontró en la raíz una copia de una versión distinta del kit: se conserva sólo el texto absorbido, no el cuerpo del kit.',
      );
    }
    return novelTail(tail, alreadyAbsorbed);
  }

  // Copia de una versión anterior del kit (o de un sdd/ ausente) sin texto del equipo: el cuerpo
  // del kit nunca es texto del equipo.
  if (isKit) {
    logger.warn(
      'Se encontró en la raíz una copia de una versión distinta del kit: su cuerpo no se absorbe.',
    );
    return textAfterProjectImport(own) || null;
  }
  return own;
}

/** Lo de `tail` que no estaba ya en `already` (comparación sin fines de línea); null si nada. */
function novelTail(tail: string, already: string | null): string | null {
  if (!tail) return null;
  if (!already) return tail;
  const t = fold(tail);
  const a = fold(already);
  if (t === a || a.includes(t)) return null;
  if (t.startsWith(a)) return t.slice(a.length).trim() || null;
  return tail;
}

/**
 * Los archivos de instrucciones de la raíz que siguen siendo reales (no links) pasan a ser una
 * copia exacta de sdd/dual-harness/<file> ANTES de correr setup-agents. Así la raíz nunca queda
 * vacía, y los dos scripts reconocen la copia como del kit y la reemplazan por el link.
 */
async function writeRootHarnessCopies(root: string): Promise<void> {
  for (const file of ROOT_HARNESS_FILES) {
    const target = resolve(root, file);
    const stat = await fs.lstat(target).catch(() => null);
    if (!stat || stat.isSymbolicLink()) continue;
    const source = resolve(root, 'sdd/dual-harness', file);
    if (!(await fs.pathExists(source))) continue;
    await fs.copy(source, target, { overwrite: true });
  }
}

async function writeGlobalJson(
  root: string,
  opts: WorkspaceOptions,
  layout: 'nx' | 'standalone',
  usesNx: boolean = layout === 'nx',
): Promise<void> {
  const apps: Record<string, string> = {};
  for (const app of opts.apps) {
    const shell = app.type === 'mfe' ? resolveMfeShell(app, opts.apps)?.name : app.shell;
    apps[app.name] = describeAppEntry({ ...app, shell }, layout);
  }

  const libs: Record<string, string> = {};
  for (const lib of opts.libs) {
    libs[lib.name] = `libs/${lib.name} — ${lib.type}`;
  }

  // La forma debe cumplir sdd/schemas/global.schema.json (additionalProperties: false).
  await fs.writeJSON(
    resolve(root, 'sdd/global.json'),
    {
      $schema: './schemas/global.schema.json',
      project: opts.projectName,
      description: opts.description,
      version: '0.1.0',
      ...(opts.sddProfile ? { profile: opts.sddProfile } : {}),
      completed_modules: [],
      in_progress_modules: [],
      pending_modules: [],
      monorepo: {
        tool:
          layout === 'standalone'
            ? 'none (standalone repo)'
            : usesNx
              ? 'Nx'
              : 'none (multi-app repo)',
        package_manager: 'pnpm',
        apps,
        libs,
      },
    },
    { spaces: 2 },
  );
}

/**
 * Valor de sdd/global.json → monorepo.apps[name]. Texto libre para el visor y las personas;
 * el identificador lógico de los registros sigue siendo apps/<name> (los schemas lo exigen).
 * Cuando el código no vive en apps/<name> se dice dónde vive, así nadie lo busca donde no está.
 */
export function describeAppEntry(
  app: AppSpec,
  layout: 'nx' | 'standalone',
): string {
  if (layout === 'standalone') {
    return `. — ${app.type} (standalone: código en la raíz del repo)`;
  }
  const codePath = app.path ?? `apps/${app.name}`;
  return codePath === `apps/${app.name}`
    ? `apps/${app.name} — ${app.type}${app.shell ? ` (shell: ${app.shell})` : ''}`
    : `${codePath} — ${app.type} (código en ${codePath}; id lógico apps/${app.name})`;
}

async function createSubprojectContext(
  root: string,
  category: 'apps' | 'libs' | 'tools',
  name: string,
  type: string,
  layout: 'nx' | 'standalone',
  codePath?: string,
  tucuUi?: boolean,
): Promise<void> {
  const dir = resolve(root, 'sdd/context', category, name);
  await fs.ensureDir(resolve(dir, 'updates'));
  await fs.writeFile(resolve(dir, 'updates/.gitkeep'), '', 'utf-8');

  const livesElsewhere = codePath && codePath !== `${category}/${name}`;
  const locationNote =
    layout === 'standalone'
      ? `> ⚠ **Repo standalone:** el código de esta app vive en la **raíz del repositorio**, no en \`${category}/${name}/\`. El identificador \`${category}/${name}\` es la convención con la que los registros SDD (global.json, specs, ciclos) refieren a este único subproyecto lógico.\n\n`
      : livesElsewhere
        ? `> ⚠ **Ubicación:** el código de este subproyecto vive en \`${codePath}/\`, no en \`${category}/${name}/\`. El identificador \`${category}/${name}\` es la convención con la que los registros SDD (global.json, specs, ciclos) refieren a él.\n\n`
        : '';

  const stackDescription =
    category === 'apps' ? describeAppStack(type, tucuUi) : undefined;
  const stackLine =
    stackDescription ?? '[Framework / librerías principales y versión]';

  const constitutionPath = resolve(dir, 'constitution.md');
  if (!(await fs.pathExists(constitutionPath))) {
    await fs.writeFile(
      constitutionPath,
      `# Constitución — ${category}/${name}

> Versión 1.0 | Última actualización: cycle-0 (inicial)
> **PLANTILLA:** completar las secciones marcadas con \`[...]\` en el primer ciclo que toque este subproyecto.

${locationNote}## 1. Propósito

- **Tipo:** ${type}
- **Rol en el sistema:** [Qué problema resuelve este subproyecto y para quién.]

## 2. Stack tecnológico

- ${stackLine}

## 3. Estructura y patrones

- [Estructura de carpetas y patrones de diseño adoptados]

## 4. Convenciones propias

- [Naming, testing, límites de dependencia con otros subproyectos]

> Las actualizaciones por ciclo/fix van como fragmentos aditivos en \`updates/\` —
> este archivo base solo lo modifica la consolidación (ver \`sdd/context/context_prompt.md\` sección 6).
`,
      'utf-8',
    );
  }

  const contextPromptPath = resolve(dir, 'context_prompt.md');
  if (!(await fs.pathExists(contextPromptPath))) {
    await fs.writeFile(
      contextPromptPath,
      `# Context Prompt — ${category}/${name}

> Entry point para agentes que trabajen sobre \`${category}/${name}\`.
> Leer junto con \`constitution.md\` de este directorio **+ \`updates/*.md\` en orden de nombre**.

${locationNote}- **Tipo:** ${type}${stackDescription ? `\n- **Stack:** ${stackDescription}` : ''}
- **Estado:** recién generado — sin ciclos SDD completados todavía.
- [Completar en el primer ciclo: módulos existentes, endpoints/componentes clave, cómo correr y testear.]
`,
      'utf-8',
    );
  }
}

/** Runs setup-agents; returns false when the script could not run or exited non-zero. */
function runSetupAgents(root: string): boolean {
  try {
    if (process.platform === 'win32') {
      exec(
        'powershell -ExecutionPolicy Bypass -File sdd/scripts/setup-agents.ps1',
        { cwd: root },
      );
    } else {
      exec('bash sdd/scripts/setup-agents.sh', { cwd: root });
    }
    return true;
  } catch {
    logger.warn(
      'setup-agents did not finish. Run `pnpm setup:agents` in the workspace to create the .claude/.github/.agents/.gemini surfaces and link root AGENTS.md/CLAUDE.md/GEMINI.md.',
    );
    return false;
  }
}

/**
 * Después de setup-agents, cualquier archivo de instrucciones que falte en la raíz se repone
 * como copia real de sdd/dual-harness/<file>: la raíz nunca queda sin instrucciones. El caso
 * normal es que ya estén (writeRootHarnessCopies los deja antes de enlazar), así que esto cubre
 * GEMINI.md cuando no existía y cualquier fallo del script; ambos instaladores reconocen la
 * copia como del kit y la convierten en link en la próxima corrida.
 */
export async function ensureRootHarnessFiles(
  root: string,
  linked: boolean,
): Promise<void> {
  for (const file of ROOT_HARNESS_FILES) {
    const target = resolve(root, file);
    // lstat, not pathExists: a link (even a dangling one) counts as "the script did its job".
    const present = await fs.lstat(target).then(
      () => true,
      () => false,
    );
    if (present) continue;
    const source = resolve(root, 'sdd/dual-harness', file);
    if (!(await fs.pathExists(source))) continue;
    await fs.copy(source, target);
    logger.warn(
      `${file}: ${linked ? 'setup-agents did not link it' : 'setup-agents failed'} — wrote a real copy from sdd/dual-harness/ instead. Run \`pnpm setup:agents\` to turn it into a link.`,
    );
  }
}
