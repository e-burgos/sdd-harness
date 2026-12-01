import { describe, it, expect, beforeAll } from 'vitest';
import { resolve, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import Ajv from 'ajv';

type Json = any;
type Catalog = {
  TOOL_PREFIX: string;
  toolNameOf(command: Json): string;
  flagNameOf(arg: Json): string;
  parseCatalog(text: string): { commands: Json[]; problems: string[] };
  toolOf(command: Json): Json;
  inputSchemaOf(command: Json): Json;
  validateArguments(command: Json, args: Json): string[];
  buildArgv(command: Json, args: Json): string[];
};

const KIT = resolve(__dirname, '../../../templates/sdd');
const SCRIPTS = join(KIT, 'scripts');
const HELP_SCRIPTS = new Set([
  'sdd-use.mjs',
  'spec-gate.mjs',
  'sdd-task.mjs',
  'sdd-fix.mjs',
  'sdd-reserve.mjs',
  'sdd-verify.mjs',
  'sdd-format.mjs',
  'sdd-merge.mjs',
  'sdd-pack.mjs',
  'sdd-release.mjs',
]);

let catalog: Catalog;
let commands: Json[];
let rawCatalog: Json;

const named = (name: string) => commands.find((command) => command.name === name) as Json;

beforeAll(async () => {
  catalog = (await import(pathToFileURL(join(SCRIPTS, 'lib/mcp-catalog.mjs')).href)) as Catalog;
  rawCatalog = JSON.parse(readFileSync(join(KIT, 'commands.json'), 'utf8'));
  commands = catalog.parseCatalog(JSON.stringify(rawCatalog)).commands;
});

describe('sdd/commands.json', () => {
  it('cumple su schema y no pierde ninguna entrada al parsearse', () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(JSON.parse(readFileSync(join(KIT, 'schemas/commands.schema.json'), 'utf8')));
    expect(validate(rawCatalog), JSON.stringify(validate.errors)).toBe(true);
    expect(commands).toHaveLength(rawCatalog.commands.length);
  });

  it('cubre los comandos del kit que operan los agentes', () => {
    expect(commands.map((command) => command.name)).toEqual([
      'use', 'gate', 'task_start', 'task_done', 'fix_open', 'fix_close', 'reserve', 'reserve_release', 'reserve_prune',
      'reserve_list', 'validate', 'verify', 'format', 'format_check', 'merge_drivers_status', 'merge_drivers_install',
      'pack', 'release', 'rebuild_tasks_index', 'rebuild_catalog',
    ]);
  });

  it('cada comando apunta a un script que existe y a un script de package.json que lo ejecuta', () => {
    const pkg = JSON.parse(readFileSync(join(KIT, 'templates/nx-workspace/package.json'), 'utf8')) as { scripts: Record<string, string> };
    for (const command of commands) {
      expect(existsSync(join(SCRIPTS, command.script)), command.name).toBe(true);
      expect(pkg.scripts[command.pnpm], command.name).toContain(`sdd/scripts/${command.script}`);
    }
  });

  it('los nombres de tool y de argumento son únicos y los flags con guion bajo declaran su flag real', () => {
    const names = commands.map((command) => catalog.toolNameOf(command));
    expect(new Set(names).size).toBe(names.length);
    for (const command of commands) {
      const args = command.args.map((arg: Json) => arg.name);
      expect(new Set(args).size, command.name).toBe(args.length);
      for (const arg of command.args.filter((item: Json) => item.kind !== 'positional')) {
        expect(catalog.flagNameOf(arg), `${command.name}.${arg.name}`).not.toContain('_');
      }
    }
  });

  it('los flags, subcomandos y --json existen en el --help real de cada script', () => {
    for (const command of commands) {
      const source = readFileSync(join(SCRIPTS, command.script), 'utf8');
      const help = HELP_SCRIPTS.has(command.script)
        ? (() => {
            const run = spawnSync(process.execPath, [join(SCRIPTS, command.script), '--help'], { encoding: 'utf8' });
            return `${run.stdout}${run.stderr}`;
          })()
        : source;
      const wanted = [
        ...(command.prefix ?? []),
        ...(command.suffix ?? []),
        ...command.args.filter((arg: Json) => arg.kind !== 'positional').map((arg: Json) => `--${catalog.flagNameOf(arg)}`),
        ...(command.output === 'json' ? ['--json'] : []),
      ];
      for (const token of wanted) expect(help, `${command.name}: ${token}`).toContain(token);
    }
  });
});

describe('inputSchema derivado', () => {
  it('lista todas las propiedades, marca las requeridas y suma project', () => {
    const schema = catalog.inputSchemaOf(named('fix_open'));
    expect(Object.keys(schema.properties)).toEqual([
      'spec', 'title', 'type', 'severity', 'author', 'hours', 'description', 'justification', 'cycle', 'project',
    ]);
    expect(schema.required).toEqual(['spec', 'title', 'type', 'severity']);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.type.enum).toEqual(['HOTFIX', 'BUGFIX', 'FIX', 'IMPROVEMENT']);
  });

  it('la descripción dice si la tool escribe y la anotación es coherente', () => {
    const writes = catalog.toolOf(named('fix_open'));
    const reads = catalog.toolOf(named('gate'));
    expect(writes.name).toBe('sdd_fix_open');
    expect(writes.description).toContain('Writes sdd/ registries');
    expect(writes.annotations.readOnlyHint).toBe(false);
    expect(reads.description).toContain('Read-only');
    expect(reads.annotations.readOnlyHint).toBe(true);
  });

  it('solo los comandos que borran estado se anuncian destructivos', () => {
    const destructive = commands.filter((command) => catalog.toolOf(command).annotations.destructiveHint).map((command) => command.name);
    expect(destructive).toEqual(['reserve_release', 'reserve_prune', 'release']);
  });

  it('project lleva una descripción corta en cada schema', () => {
    expect(catalog.inputSchemaOf(named('gate')).properties.project.description.length).toBeLessThanOrEqual(30);
  });
});

describe('validateArguments', () => {
  const fix = { spec: 'sdd-mcp', title: 'Crash on start', type: 'BUGFIX', severity: 'high' };

  it('acepta argumentos válidos y el guion solo como spec de un fix de repo', () => {
    expect(catalog.validateArguments(named('fix_open'), fix)).toEqual([]);
    expect(catalog.validateArguments(named('fix_open'), { ...fix, spec: '-' })).toEqual([]);
  });

  it('rechaza requeridos ausentes, enums, tipos y argumentos desconocidos', () => {
    const problems = catalog.validateArguments(named('fix_open'), { spec: 'x', type: 'NOPE', hours: 'a', extra: 1 });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('title: required'),
        expect.stringContaining('severity: required'),
        expect.stringContaining('type: must be one of'),
        expect.stringContaining('hours: must be a number'),
        expect.stringContaining('extra: unknown argument'),
      ]),
    );
  });

  it('rechaza posicionales que empiezan con guion y flags con guion si el script no acepta --flag=valor', () => {
    expect(catalog.validateArguments(named('fix_open'), { ...fix, title: '--type' })).toEqual([expect.stringContaining('must not start with "-"')]);
    expect(catalog.validateArguments(named('use'), { unit: '--json' })).not.toEqual([]);
    expect(catalog.validateArguments({ ...named('fix_open'), inline_flags: false }, { ...fix, description: '-x' })).toHaveLength(1);
  });

  it('acepta texto libre que empieza con guion en flags de scripts con inline_flags', () => {
    expect(catalog.validateArguments(named('fix_open'), { ...fix, description: '- punto uno\n- punto dos', justification: '--type=HOTFIX' })).toEqual([]);
    expect(catalog.buildArgv(named('fix_open'), { ...fix, description: '--type=HOTFIX' })).toEqual([
      'sdd-mcp', 'Crash on start', '--type=BUGFIX', '--severity=high', '--description=--type=HOTFIX', '--json',
    ]);
  });

  it('el título del fix no admite saltos de línea', () => {
    expect(catalog.validateArguments(named('fix_open'), { ...fix, title: 'uno\ndos' })).toEqual([expect.stringContaining('title: does not match')]);
  });

  it('rechaza rutas con .. o absolutas en los argumentos de tipo path', () => {
    const base = { spec: 'sdd-mcp', cycle: 'cycle-01', task: 'TASK-001', model: 'sonnet', effort: 'medium', agent: 'planner', tokens: 10 };
    expect(catalog.validateArguments(named('task_done'), { ...base, files: ['a/b.ts'] })).toEqual([]);
    expect(catalog.validateArguments(named('task_done'), { ...base, files: ['../etc/passwd'] })).toEqual([expect.stringContaining('without ".."')]);
    expect(catalog.validateArguments(named('task_done'), { ...base, files: ['/etc/passwd'] })).toHaveLength(1);
    expect(catalog.validateArguments(named('release'), { files: ['a\\..\\b'] })).toHaveLength(1);
  });

  it('valida límites, patrones y enteros', () => {
    expect(catalog.validateArguments(named('reserve'), { spec: 'sdd-mcp', ep: 0 })).toEqual([expect.stringContaining('>= 1')]);
    expect(catalog.validateArguments(named('reserve'), { spec: 'sdd-mcp', ep: 1.5 })).toEqual([expect.stringContaining('an integer')]);
    expect(catalog.validateArguments(named('task_start'), { spec: 'sdd-mcp', cycle: 'cycle-1', task: 'TASK-001' })).toEqual([expect.stringContaining('cycle: does not match')]);
    expect(catalog.validateArguments(named('fix_open'), { ...fix, title: 'x'.repeat(121) })).toEqual([expect.stringContaining('longer than 120')]);
  });

  it('no deja saltear un posicional opcional si uno posterior viene dado', () => {
    const args = { spec: 'sdd-mcp', cycle: 'cycle-01', unit: 'B-01' };
    expect(catalog.validateArguments(named('pack'), args)).toEqual([expect.stringContaining('unit: needs role')]);
  });

  it('rechaza argumentos que no son un objeto', () => {
    expect(catalog.validateArguments(named('gate'), 'x')).toEqual(['arguments must be an object']);
  });
});

describe('buildArgv', () => {
  it('arma posicionales, flags y --json en ese orden, sin shell', () => {
    const argv = catalog.buildArgv(named('fix_open'), { spec: '-', title: 'Un título con espacios', type: 'FIX', severity: 'low', hours: 2 });
    expect(argv).toEqual(['-', 'Un título con espacios', '--type=FIX', '--severity=low', '--hours=2', '--json']);
  });

  it('sin inline_flags (catálogo viejo) mantiene --flag valor', () => {
    const legacy = { ...named('fix_open'), inline_flags: undefined };
    expect(catalog.buildArgv(legacy, { spec: '-', title: 'T', type: 'FIX', severity: 'low' })).toEqual(['-', 'T', '--type', 'FIX', '--severity', 'low', '--json']);
  });

  it('solo los scripts que aceptan --flag=valor lo declaran', () => {
    const inline = commands.filter((command) => command.inline_flags).map((command) => command.name);
    expect(inline).toEqual(['task_done', 'fix_open', 'fix_close', 'reserve', 'reserve_release', 'verify', 'pack']);
    const valueFlags = commands.filter((command) => command.args.some((arg: Json) => arg.kind === 'flag')).map((command) => command.name);
    expect(valueFlags).toEqual(inline);
  });

  it('antepone el prefijo fijo y pone el sufijo antes de los flags', () => {
    expect(catalog.buildArgv(named('reserve_release'), { spec: 'sdd-mcp', app: 'apps/cli' })).toEqual(['release', 'sdd-mcp', '--app=apps/cli', '--json']);
    expect(catalog.buildArgv(named('format_check'), {})).toEqual(['--check', '--json']);
    expect(catalog.buildArgv(named('task_start'), { spec: 's', cycle: 'cycle-01', task: 'TASK-001', force: true })).toEqual(['s', 'cycle-01', 'TASK-001', 'start', '--force']);
  });

  it('une los arrays con join, repite los que no lo tienen y renombra flags', () => {
    const argv = catalog.buildArgv(named('task_done'), {
      spec: 's', cycle: 'cycle-01', task: 'TASK-002', files: ['a.ts', 'b.ts'], commit: ['abc1234'], tokens_in: 10, tokens_out: 5,
      model: 'sonnet', effort: 'high', agent: 'implementor-back', approx: true, pack_miss: ['x.md', 'y.md'],
    });
    expect(argv).toEqual([
      's', 'cycle-01', 'TASK-002', 'done', '--files=a.ts,b.ts', '--commit=abc1234', '--tokens-in=10', '--tokens-out=5',
      '--model=sonnet', '--effort=high', '--agent=implementor-back', '--approx', '--pack-miss=x.md', '--pack-miss=y.md',
    ]);
    expect(catalog.buildArgv(named('verify'), { app: 'apps/cli', mode: 'quick', max_workers: 2, files: [] })).toEqual(['apps/cli', 'quick', '--maxWorkers=2', '--json']);
  });

  it('omite switches en false y no agrega --json a los comandos de texto', () => {
    expect(catalog.buildArgv(named('validate'), { closing: false })).toEqual([]);
    expect(catalog.buildArgv(named('validate'), { closing: true })).toEqual(['--closing']);
  });

  it('expande un posicional de tipo array', () => {
    expect(catalog.buildArgv(named('release'), { files: ['a.ts', 'b.ts'] })).toEqual(['a.ts', 'b.ts', '--json']);
  });
});

describe('parseCatalog', () => {
  it('descarta las entradas mal formadas y avisa cuáles', () => {
    const doc = { version: 1, commands: [named('gate'), { name: 'Bad Name' }, { ...named('use'), script: '../x.mjs' }] };
    const parsed = catalog.parseCatalog(JSON.stringify(doc));
    expect(parsed.commands.map((command) => command.name)).toEqual(['gate']);
    expect(parsed.problems).toHaveLength(2);
  });

  it('rechaza un archivo que no es un catálogo versión 1', () => {
    expect(() => catalog.parseCatalog('{"version":2,"commands":[]}')).toThrow(/version 1/);
    expect(() => catalog.parseCatalog('no json')).toThrow();
  });
});
