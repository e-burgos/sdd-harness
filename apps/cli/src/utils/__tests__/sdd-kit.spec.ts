import { describe, it, expect } from 'vitest';
import { resolve, join } from 'node:path';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';

const KIT = resolve(__dirname, '../../../templates/sdd');
const SKILL_DIR = join(KIT, 'skills', 'sdd-kit');
const ROLES = ['orchestrator', 'functional', 'planner', 'architect', 'implementor-back', 'implementor-front', 'reviewer', 'steward'];
const OWN_TOOLS = ['sdd_projects', 'sdd_status', 'sdd_context'];
const SKILL_BYTE_CAP = 8_000;
const PLAYBOOK_BYTE_CAP = 3_000;
const CORE_BYTE_CAP = 6_000;

const read = (path: string) => readFileSync(path, 'utf8');
const bytes = (path: string) => Buffer.byteLength(read(path));
const markdownIn = (dir: string) =>
  readdirSync(join(SKILL_DIR, dir))
    .filter((file) => file.endsWith('.md'))
    .map((file) => join(SKILL_DIR, dir, file));

const catalog = JSON.parse(read(join(KIT, 'commands.json'))) as { commands: { name: string }[] };
const packageScripts = (JSON.parse(read(join(KIT, 'templates/nx-workspace/package.json'))) as { scripts: Record<string, string> }).scripts;
const toolNames = catalog.commands.map((command) => `sdd_${command.name}`);
const operationalDocs = [...markdownIn('playbooks'), ...markdownIn('roles')];
const allSkillDocs = [join(SKILL_DIR, 'SKILL.md'), ...operationalDocs];
const mentions = (pattern: RegExp, files: string[]) => [...new Set(files.flatMap((file) => [...read(file).matchAll(pattern)].map((match) => match[1] ?? match[0])))];

describe('skill sdd-kit', () => {
  it('lleva SKILL.md en mayúscula con frontmatter name y description que la disparan', () => {
    const text = read(join(SKILL_DIR, 'SKILL.md'));
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text);
    expect(frontmatter).not.toBeNull();
    expect(frontmatter![1]).toMatch(/^name: sdd-kit$/m);
    const description = /^description: (.+)$/m.exec(frontmatter![1])?.[1] ?? '';
    for (const trigger of ['specs', 'ciclos', 'fixes', 'registros', 'kit']) expect(description, trigger).toContain(trigger);
    expect(readdirSync(SKILL_DIR)).toContain('SKILL.md');
  });

  it('toda tool sdd_* que nombra existe en el catálogo o entre las propias del servidor', () => {
    const known = new Set([...toolNames, ...OWN_TOOLS]);
    const named = mentions(/\b(sdd_[a-z][a-z_]*)\b/g, allSkillDocs);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => !known.has(name))).toEqual([]);
  });

  it('todo pnpm sdd:* que nombra es un script del package.json del kit', () => {
    const named = mentions(/pnpm (sdd:[a-z-]+)/g, allSkillDocs);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((script) => packageScripts[script] === undefined)).toEqual([]);
  });

  it('todo comando del catálogo aparece en algún playbook o rol', () => {
    const text = operationalDocs.map(read).join('\n');
    const missing = toolNames.filter((tool) => !new RegExp(`\\b${tool}\\b`).test(text));
    expect(missing).toEqual([]);
  });

  it('las tools propias del servidor aparecen en los playbooks', () => {
    const text = operationalDocs.map(read).join('\n');
    expect(OWN_TOOLS.filter((tool) => !new RegExp(`\\b${tool}\\b`).test(text))).toEqual([]);
  });

  it('cubre las situaciones y los roles que el ciclo promete', () => {
    expect(readdirSync(join(SKILL_DIR, 'playbooks')).sort()).toEqual([
      'abrir-ciclo.md', 'arrancar-sesion.md', 'cerrar-ciclo-o-fix.md', 'cerrar-task.md', 'fix-sobre-spec-cerrada.md',
      'integrar-ramas.md', 'specs-en-paralelo.md', 'status-y-salud.md',
    ]);
    expect(readdirSync(join(SKILL_DIR, 'roles')).sort()).toEqual(ROLES.map((role) => `${role}.md`).sort());
  });

  it('SKILL.md indexa cada playbook y cada rol, y cada archivo que referencia existe', () => {
    const skill = read(join(SKILL_DIR, 'SKILL.md'));
    for (const file of operationalDocs) {
      const relative = file.slice(SKILL_DIR.length + 1);
      expect(skill, relative).toContain(relative);
    }
    for (const reference of mentions(/`((?:playbooks|roles)\/[a-z-]+\.md)`/g, allSkillDocs)) {
      expect(existsSync(join(SKILL_DIR, reference)), reference).toBe(true);
    }
  });

  it('respeta los topes de tamaño: el SKILL.md y una pantalla por playbook', () => {
    expect(bytes(join(SKILL_DIR, 'SKILL.md'))).toBeLessThanOrEqual(SKILL_BYTE_CAP);
    for (const file of operationalDocs) expect(bytes(file), file).toBeLessThanOrEqual(PLAYBOOK_BYTE_CAP);
  });

  it('no repite el contenido de las reglas: las nombra', () => {
    for (const rule of ['sdd-gates', 'sdd-execution', 'sdd-context', 'sdd-model-budget']) {
      expect(operationalDocs.concat(join(SKILL_DIR, 'SKILL.md')).map(read).join('\n'), rule).toContain(rule);
    }
  });
});

describe('agentes y skills de rol apuntan a su playbook', () => {
  it.each(ROLES)('el agente %s referencia la skill sdd-kit y su playbook de rol', (role) => {
    const agent = read(join(KIT, 'agents', `sdd-${role}.agent.md`));
    expect(agent).toContain('`sdd-kit`');
    expect(agent).toContain(`roles/${role}.md`);
    expect(existsSync(join(SKILL_DIR, 'roles', `${role}.md`))).toBe(true);
  });

  it.each(ROLES)('la skill sdd-%s referencia su playbook de rol', (role) => {
    const skill = read(join(KIT, 'skills', `sdd-${role}`, 'SKILL.md'));
    expect(skill).toContain('sdd-kit');
    expect(skill).toContain(`roles/${role}.md`);
  });

  it('el arquitecto toma los ids de la reserva de la spec y el reviewer cierra con las tools nuevas', () => {
    const architect = read(join(KIT, 'agents', 'sdd-architect.agent.md'));
    expect(architect).toContain('sdd_reserve_list');
    expect(architect).toContain('nunca máximo + 1 a ciegas');
    const architectRole = read(join(SKILL_DIR, 'roles', 'architect.md'));
    expect(architectRole).toContain('sdd_reserve_list');
    const reviewerRole = read(join(SKILL_DIR, 'roles', 'reviewer.md'));
    for (const tool of ['sdd_validate {closing: true}', 'sdd_reserve_prune', 'sdd_fix_close']) expect(reviewerRole, tool).toContain(tool);
  });

  it('el steward rutea el MCP, las reservas, los drivers y el formato', () => {
    const agent = read(join(KIT, 'agents', 'sdd-steward.agent.md'));
    for (const topic of ['sdd:mcp', 'Reservas de ids y archivos', 'merge drivers', 'formato de registros']) expect(agent, topic).toContain(topic);
    const skill = read(join(KIT, 'skills', 'sdd-steward', 'SKILL.md'));
    for (const topic of ['pnpm sdd:mcp --status', 'sdd:reserve list', 'sdd-merge.mjs status', 'sdd:format --check']) expect(skill, topic).toContain(topic);
  });

  it('el catálogo cubre sdd:reserve, sdd:fix, sdd:merge-drivers y sdd:format que los agentes antes no conocían', () => {
    const text = allSkillDocs.map(read).join('\n');
    for (const topic of ['pnpm sdd:reserve', 'pnpm sdd:fix', 'pnpm sdd:merge-drivers', 'pnpm sdd:format', '--closing', '--maxWorkers', 'pnpm sdd:mcp']) {
      expect(text, topic).toContain(topic);
    }
  });
});

describe('regla cero y núcleos', () => {
  const cores = ['AGENTS', 'CLAUDE', 'GEMINI'].map((name) => ({ name, text: read(join(KIT, 'dual-harness', `${name}.md`)) }));
  const blockOf = (text: string) => text.slice(text.indexOf('<!-- regla-cero:start -->'), text.indexOf('<!-- regla-cero:end -->'));
  const lineOf = (text: string) => /- \*\*Operar el kit:\*\*[\s\S]*?(?=\n\n|\n- )/.exec(blockOf(text))?.[0] ?? '';

  it.each(cores)('$name lleva la línea de operación del kit dentro del bloque regla-cero', ({ text }) => {
    const line = lineOf(text);
    expect(line).toContain('MCP `sdd`');
    expect(line).toContain('`sdd_status`');
    expect(line).toContain('`pnpm sdd:*`');
    expect(line).toContain('`sdd-kit`');
  });

  it('la línea es idéntica en los tres núcleos', () => {
    const lines = new Set(cores.map(({ text }) => lineOf(text)));
    expect(lines.size).toBe(1);
  });

  it.each(cores)('$name sigue bajo el tope de núcleo', ({ name }) => {
    expect(statSync(join(KIT, 'dual-harness', `${name}.md`)).size).toBeLessThanOrEqual(CORE_BYTE_CAP);
  });
});
