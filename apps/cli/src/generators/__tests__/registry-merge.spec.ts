import { describe, it, expect, beforeAll } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Json = any;
type Conflict = { path: string; ours: Json; theirs: Json };
type Lib = {
  mergeJson(base: Json, ours: Json, theirs: Json): { doc: Json; conflicts: Conflict[] };
  renderJsonWithConflicts(doc: Json, conflicts: Conflict[]): string;
  mergeConstitution(base: string, ours: string, theirs: string): { text: string; conflicts: Conflict[]; fallback: boolean };
};

let lib: Lib;
beforeAll(async () => {
  lib = (await import(pathToFileURL(resolve(__dirname, '../../../templates/sdd/scripts/lib/registry-merge.mjs')).href)) as Lib;
});

const endpoint = (id: string, extra: Json = {}) => ({
  id,
  method: 'GET',
  path: `/${id.toLowerCase()}`,
  status: 'defined',
  description: `endpoint ${id}`,
  changelog: [],
  ...extra,
});

const apiOf = (...endpoints: Json[]) => ({ 'apps/api': { endpoints } });

describe('mergeJson · api.json', () => {
  it('une altas de endpoints en los dos lados', () => {
    const base = apiOf(endpoint('EP-001'));
    const ours = apiOf(endpoint('EP-001'), endpoint('EP-002'));
    const theirs = apiOf(endpoint('EP-001'), endpoint('EP-003'));
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints.map((e: Json) => e.id)).toEqual(['EP-001', 'EP-002', 'EP-003']);
  });

  it('toma el cambio de un solo lado', () => {
    const base = apiOf(endpoint('EP-001'));
    const theirs = apiOf(endpoint('EP-001', { status: 'implemented' }));
    const { doc, conflicts } = lib.mergeJson(base, base, theirs);
    expect(conflicts).toEqual([]);
    expect(doc).toEqual(theirs);
  });

  it('el mismo campo cambiado distinto es un conflicto con ruta', () => {
    const base = apiOf(endpoint('EP-001'));
    const ours = apiOf(endpoint('EP-001', { description: 'ours' }));
    const theirs = apiOf(endpoint('EP-001', { description: 'theirs' }));
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      path: 'apps/api.endpoints[EP-001].description',
      ours: 'ours',
      theirs: 'theirs',
    });
    const text = lib.renderJsonWithConflicts(doc, conflicts);
    expect(text).toContain('<<<<<<< ours\n        "description": "ours",\n=======\n        "description": "theirs",\n>>>>>>> theirs');
  });

  it('campos distintos del mismo endpoint se combinan', () => {
    const base = apiOf(endpoint('EP-001'));
    const ours = apiOf(endpoint('EP-001', { status: 'implemented' }));
    const theirs = apiOf(endpoint('EP-001', { description: 'nuevo' }));
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints[0]).toMatchObject({ status: 'implemented', description: 'nuevo' });
  });

  it('borrado de un lado y modificado del otro es conflicto', () => {
    const base = apiOf(endpoint('EP-001'), endpoint('EP-002'));
    const ours = apiOf(endpoint('EP-001'));
    const theirs = apiOf(endpoint('EP-001'), endpoint('EP-002', { status: 'implemented' }));
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].path).toBe('apps/api.endpoints[EP-002]');
    expect(conflicts[0].ours).toBeUndefined();
    expect(lib.renderJsonWithConflicts(doc, conflicts)).toContain('(deleted)');
  });

  it('borrado de un lado y sin cambios del otro se borra', () => {
    const base = apiOf(endpoint('EP-001'), endpoint('EP-002'));
    const ours = apiOf(endpoint('EP-001'));
    const { doc, conflicts } = lib.mergeJson(base, ours, base);
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints.map((e: Json) => e.id)).toEqual(['EP-001']);
  });

  it('une el changelog sin duplicar', () => {
    const shared = { cycle: 1, date: '2026-01-01', change: 'created' };
    const base = apiOf(endpoint('EP-001', { changelog: [shared] }));
    const ours = apiOf(endpoint('EP-001', { changelog: [shared, { cycle: 2, date: '2026-02-01', change: 'ours' }] }));
    const theirs = apiOf(
      endpoint('EP-001', {
        changelog: [shared, { cycle: 2, date: '2026-02-01', change: 'ours' }, { cycle: 3, date: '2026-03-01', change: 'theirs' }],
      }),
    );
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints[0].changelog.map((c: Json) => c.change)).toEqual(['created', 'ours', 'theirs']);
  });

  it('el changelog con entradas nuevas distintas en ambos lados conserva las dos', () => {
    const base = apiOf(endpoint('EP-001'));
    const ours = apiOf(endpoint('EP-001', { changelog: [{ cycle: 2, change: 'a' }] }));
    const theirs = apiOf(endpoint('EP-001', { changelog: [{ cycle: 3, change: 'b' }] }));
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints[0].changelog).toEqual([
      { cycle: 2, change: 'a' },
      { cycle: 3, change: 'b' },
    ]);
  });

  it('altas de una app nueva en cada lado', () => {
    const base = { 'apps/api': { endpoints: [] } };
    const ours = { 'apps/api': { endpoints: [] }, 'apps/web': { endpoints: [endpoint('EP-001')] } };
    const theirs = { 'apps/api': { endpoints: [endpoint('EP-001')] } };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(Object.keys(doc)).toEqual(['apps/api', 'apps/web']);
    expect(doc['apps/api'].endpoints).toHaveLength(1);
  });

  it('un JSON base ausente se trata como vacío', () => {
    const { doc, conflicts } = lib.mergeJson(undefined, { a: 1 }, { b: 2 });
    expect(conflicts).toEqual([]);
    expect(doc).toEqual({ a: 1, b: 2 });
  });
});

describe('mergeJson · global.json', () => {
  const module = (name: string, extra: Json = {}) => ({ module: name, spec: `spec-${name}`, ...extra });

  it('módulos movidos de pendiente a en curso por los dos lados', () => {
    const base = {
      version: '0.1.0',
      completed_modules: [],
      in_progress_modules: [],
      pending_modules: [module('a'), module('b'), module('c')],
    };
    const ours = { ...base, in_progress_modules: [module('a')], pending_modules: [module('b'), module('c')] };
    const theirs = { ...base, in_progress_modules: [module('b')], pending_modules: [module('a'), module('c')] };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc.in_progress_modules.map((m: Json) => m.module)).toEqual(['a', 'b']);
    expect(doc.pending_modules.map((m: Json) => m.module)).toEqual(['c']);
  });

  it('un módulo completado en los dos lados con el mismo contenido no duplica', () => {
    const done = module('a', { completed_at: '2026-01-01' });
    const base = { completed_modules: [], pending_modules: [module('a')] };
    const side = { completed_modules: [done], pending_modules: [] };
    const { doc, conflicts } = lib.mergeJson(base, side, side);
    expect(conflicts).toEqual([]);
    expect(doc.completed_modules).toEqual([done]);
  });

  it('la versión cambiada distinto en los dos lados es conflicto', () => {
    const { conflicts } = lib.mergeJson({ version: '0.1.0' }, { version: '0.2.0' }, { version: '0.3.0' });
    expect(conflicts.map((c) => c.path)).toEqual(['version']);
  });
});

describe('mergeJson · otros registros', () => {
  it('specs/index.json con specs nuevas en ambos lados', () => {
    const spec = (id: string) => ({ id, slug: id, status: 'draft' });
    const base = { $schema: './x', specs: [spec('spec-a-001')] };
    const ours = { ...base, specs: [spec('spec-a-001'), spec('spec-a-002')] };
    const theirs = { ...base, specs: [spec('spec-a-001'), spec('spec-a-003')] };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc.specs.map((s: Json) => s.id)).toEqual(['spec-a-001', 'spec-a-002', 'spec-a-003']);
  });

  it('fixes.json con fixes nuevos en ambos lados', () => {
    const fix = (id: string) => ({ id, status: 'pending', title: id });
    const base = { fixes: [fix('FIX-a-001')] };
    const ours = { fixes: [fix('FIX-a-001'), fix('FIX-a-002')] };
    const theirs = { fixes: [fix('FIX-a-001'), fix('FIX-b-001')] };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc.fixes.map((f: Json) => f.id)).toEqual(['FIX-a-001', 'FIX-a-002', 'FIX-b-001']);
  });

  it('schema.json con tablas como claves de objeto', () => {
    const table = (extra: Json = {}) => ({ columns: [{ name: 'id', type: 'uuid' }], ...extra });
    const base = { 'apps/api': { tables: { users: table() } } };
    const ours = { 'apps/api': { tables: { users: table(), orders: table() } } };
    const theirs = { 'apps/api': { tables: { users: table(), invoices: table() } } };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(Object.keys(doc['apps/api'].tables)).toEqual(['users', 'orders', 'invoices']);
  });

  it('listas de strings se unen por igualdad', () => {
    const { doc, conflicts } = lib.mergeJson({ tags: ['a'] }, { tags: ['a', 'b'] }, { tags: ['a', 'c', 'b'] });
    expect(conflicts).toEqual([]);
    expect(doc.tags).toEqual(['a', 'b', 'c']);
  });

  it('dos conflictos en el mismo documento llevan sus dos rutas', () => {
    const base = { a: 1, b: 1 };
    const { doc, conflicts } = lib.mergeJson(base, { a: 2, b: 2 }, { a: 3, b: 3 });
    expect(conflicts.map((c) => c.path)).toEqual(['a', 'b']);
    const text = lib.renderJsonWithConflicts(doc, conflicts);
    expect(text.match(/<<<<<<< ours/g)).toHaveLength(2);
  });
});

describe('renderJsonWithConflicts', () => {
  it('sin conflictos emite JSON canónico con salto de línea final', () => {
    expect(lib.renderJsonWithConflicts({ a: [1, { b: 2 }] }, [])).toBe(
      `${JSON.stringify({ a: [1, { b: 2 }] }, null, 2)}\n`,
    );
  });
});

const constitution = (rows: string[], tail = 'fin') =>
  [
    '# Constitución',
    '',
    '| Subproyecto | Tipo | Rol en el sistema |',
    '| ----------- | ---- | ----------------- |',
    ...rows,
    '',
    tail,
    '',
  ].join('\n');

describe('mergeConstitution', () => {
  const rowA = '| apps/a | api | Gateway |';
  const rowB = '| apps/b | web | Portal |';
  const rowC = '| apps/c | lib | Utils |';

  it('une filas nuevas de los dos lados', () => {
    const result = lib.mergeConstitution(constitution([rowA]), constitution([rowA, rowB]), constitution([rowA, rowC]));
    expect(result).toMatchObject({ conflicts: [], fallback: false });
    expect(result.text).toBe(constitution([rowA, rowB, rowC]));
  });

  it('el cambio de un solo lado gana', () => {
    const changed = '| apps/a | api | Gateway público |';
    const result = lib.mergeConstitution(constitution([rowA]), constitution([rowA]), constitution([changed]));
    expect(result.conflicts).toEqual([]);
    expect(result.text).toBe(constitution([changed]));
  });

  it('une una celda de rol con separador entre las dos versiones sin duplicar', () => {
    const base = '| apps/a | api | Gateway · Auth |';
    const ours = '| apps/a | api | Gateway · Auth · Billing |';
    const theirs = '| apps/a | api | Gateway · Auth · Billing · Reports |';
    const result = lib.mergeConstitution(constitution([base]), constitution([ours]), constitution([theirs]));
    expect(result.conflicts).toEqual([]);
    expect(result.text).toBe(constitution(['| apps/a | api | Gateway · Auth · Billing · Reports |']));
  });

  it('une entradas distintas agregadas a una celda con separador', () => {
    const base = '| apps/a | api | Gateway · Auth |';
    const ours = '| apps/a | api | Gateway · Auth · Billing |';
    const theirs = '| apps/a | api | Gateway · Auth · Reports |';
    const result = lib.mergeConstitution(constitution([base]), constitution([ours]), constitution([theirs]));
    expect(result.conflicts).toEqual([]);
    expect(result.text).toBe(constitution(['| apps/a | api | Gateway · Auth · Billing · Reports |']));
  });

  it('la misma celda sin separador cambiada distinto es un conflicto', () => {
    const ours = '| apps/a | api | Ours |';
    const theirs = '| apps/a | api | Theirs |';
    const result = lib.mergeConstitution(constitution([rowA]), constitution([ours]), constitution([theirs]));
    expect(result.fallback).toBe(false);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].path).toContain('apps/a');
    expect(result.text).toContain(`<<<<<<< ours\n${ours}\n=======\n${theirs}\n>>>>>>> theirs`);
  });

  it('texto fuera de la tabla cambiado en los dos lados pide el merge de texto', () => {
    const result = lib.mergeConstitution(constitution([rowA]), constitution([rowA], 'ours'), constitution([rowA], 'theirs'));
    expect(result.fallback).toBe(true);
  });

  it('texto fuera de la tabla cambiado en un lado y filas en el otro se combinan', () => {
    const result = lib.mergeConstitution(constitution([rowA]), constitution([rowA], 'nuevo cierre'), constitution([rowA, rowB]));
    expect(result).toMatchObject({ conflicts: [], fallback: false });
    expect(result.text).toBe(constitution([rowA, rowB], 'nuevo cierre'));
  });

  it('un lado agrega una tabla nueva y el otro agrega filas a la existente', () => {
    const extra = ['', '| Archivo | Rol |', '| ------- | --- |', '| x | y |'];
    const withTable = `${constitution([rowA]).trimEnd()}\n${extra.join('\n')}\n`;
    const result = lib.mergeConstitution(constitution([rowA]), withTable, constitution([rowA, rowB]));
    expect(result.conflicts).toEqual([]);
    expect(result.text).toContain('| apps/b | web | Portal |');
    expect(result.text).toContain('| x | y |');
  });
});

describe('mergeJson · arrays sin identidad (FIX-e-burgos-023)', () => {
  const entry = (change: string) => ({ date: '2026-01-01', change });
  const withLog = (...changelog: Json[]) => apiOf(endpoint('EP-001', { changelog }));
  const changelogPath = 'apps/api.endpoints[EP-001].changelog';

  it('la misma entrada editada distinto en los dos lados es conflicto, no duplicado', () => {
    const { conflicts } = lib.mergeJson(withLog(entry('a')), withLog(entry('a ours')), withLog(entry('a theirs')));
    expect(conflicts.map((c) => c.path)).toEqual([changelogPath]);
  });

  it('borrar de un lado y editar del otro es conflicto, no revive la entrada', () => {
    const base = withLog(entry('a'), entry('b'));
    const { conflicts } = lib.mergeJson(base, withLog(entry('b')), withLog(entry('a fixed'), entry('b')));
    expect(conflicts.map((c) => c.path)).toEqual([changelogPath]);
  });

  it('borrar de un lado y agregar otra cosa del otro sigue limpio', () => {
    const base = withLog(entry('a'), entry('b'));
    const { doc, conflicts } = lib.mergeJson(base, withLog(entry('b')), withLog(entry('a'), entry('b'), entry('c')));
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints[0].changelog).toEqual([entry('b'), entry('c')]);
  });

  it('la misma edición en los dos lados no es conflicto', () => {
    const base = withLog(entry('a'), entry('b'));
    const { doc, conflicts } = lib.mergeJson(base, withLog(entry('a2'), entry('b')), withLog(entry('a2'), entry('b'), entry('c')));
    expect(conflicts).toEqual([]);
    expect(doc['apps/api'].endpoints[0].changelog).toEqual([entry('a2'), entry('b'), entry('c')]);
  });

  it('el mismo string renombrado distinto en los dos lados es conflicto', () => {
    const { conflicts } = lib.mergeJson({ tags: ['a'] }, { tags: ['x'] }, { tags: ['y'] });
    expect(conflicts.map((c) => c.path)).toEqual(['tags']);
  });

  it('un id duplicado no degrada el array a unión: es conflicto', () => {
    const twin = (method: string, extra: Json = {}) => ({ ...endpoint('EP-001', extra), method });
    const base = apiOf(twin('GET'), twin('POST'), endpoint('EP-002', { status: 'planned' }));
    const ours = apiOf(twin('GET'), twin('POST'), endpoint('EP-002', { status: 'implemented' }));
    const theirs = apiOf(twin('GET'), twin('POST'), endpoint('EP-002', { status: 'planned', description: 'd' }));
    const { conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts.map((c) => c.path)).toEqual(['apps/api.endpoints']);
  });
});

describe('mergeJson · reservations.json (FIX-e-burgos-023)', () => {
  const reservation = (app: string, extra: Json = {}) => ({ spec: 'spec-x-001-a', app, created_at: '2026-01-01', ...extra });

  it('una reserva liberada de un lado y tocada del otro es conflicto', () => {
    const base = { policy: 'warn', reservations: [reservation('api', { migration: '5' }), reservation('web')] };
    const ours = { policy: 'warn', reservations: [] };
    const theirs = { policy: 'warn', reservations: [reservation('api', { migration: '6' }), reservation('web')] };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts.map((c) => c.path)).toEqual(['reservations[spec-x-001-a:api]']);
    expect(doc.reservations).toHaveLength(1);
  });

  it('reservas de dos apps de la misma spec se unen por spec+app', () => {
    const base = { policy: 'warn', reservations: [reservation('api')] };
    const ours = { policy: 'warn', reservations: [reservation('api'), reservation('web')] };
    const theirs = { policy: 'warn', reservations: [reservation('api', { migration: '7' })] };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc.reservations).toEqual([reservation('api', { migration: '7' }), reservation('web')]);
  });
});

describe('mergeJson · detalles (FIX-e-burgos-023)', () => {
  it('una clave __proto__ sobrevive al merge como propiedad propia', () => {
    const base = JSON.parse('{"a":1}');
    const ours = JSON.parse('{"a":1,"x":1}');
    const theirs = JSON.parse('{"a":1,"__proto__":{"keep":"me"}}');
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(Object.hasOwn(doc, '__proto__')).toBe(true);
    expect(lib.renderJsonWithConflicts(doc, [])).toContain('"__proto__": {');
  });

  it('un lado reordena un array con identidad y el otro solo agrega: queda el orden nuevo con el alta al final', () => {
    const module = (name: string) => ({ module: name, spec: `spec-${name}` });
    const base = { pending_modules: [module('a'), module('b'), module('c')] };
    const ours = { pending_modules: [module('a'), module('b'), module('c'), module('d')] };
    const theirs = { pending_modules: [module('c'), module('a'), module('b')] };
    const { doc, conflicts } = lib.mergeJson(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(doc.pending_modules.map((m: Json) => m.module)).toEqual(['c', 'a', 'b', 'd']);
  });
});

describe('mergeConstitution · tablas que no se pueden mezclar por fila (FIX-e-burgos-023)', () => {
  const header = ['| Subproyecto | Tipo | Rol en el sistema |', '| ----------- | ---- | ----------------- |'];
  const wideHeader = ['| Subproyecto | Tipo | Rol en el sistema | Owner |', '| ----------- | ---- | ----------------- | ----- |'];
  const doc = (...parts: string[]) => ['# Constitución', '', ...parts, '', '## Fin', ''].join('\n');
  const rowA = '| apps/api | app | API |';
  const rowB = '| apps/web | app | Web |';

  it('un lado agrega una columna y el otro una fila: merge de texto', () => {
    const result = lib.mergeConstitution(
      doc(...header, rowA),
      doc(...wideHeader, '| apps/api | app | API | ana |'),
      doc(...header, rowA, rowB),
    );
    expect(result.fallback).toBe(true);
  });

  it('un lado borra la tabla y el otro le agrega una fila: merge de texto', () => {
    const result = lib.mergeConstitution(doc('## T', ...header, rowA), doc('## T'), doc('## T', ...header, rowA, rowB));
    expect(result.fallback).toBe(true);
  });

  it('un lado borra la tabla y el otro no la toca: se borra', () => {
    const result = lib.mergeConstitution(doc('## T', ...header, rowA), doc('## T'), doc('## T', ...header, rowA));
    expect(result.fallback).toBe(false);
    expect(result.text).not.toContain(rowA);
  });

  it('una tabla con el mismo encabezado insertada antes corre las demás: merge de texto', () => {
    const result = lib.mergeConstitution(
      doc('## Back', ...header, rowA),
      doc('## Front', ...header, rowB, '', '## Back', ...header, rowA),
      doc('## Back', ...header, rowA, '| apps/worker | app | Jobs |'),
    );
    expect(result.fallback).toBe(true);
  });
});
