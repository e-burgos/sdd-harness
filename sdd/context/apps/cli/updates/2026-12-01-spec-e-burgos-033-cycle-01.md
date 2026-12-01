# apps/cli — spec-e-burgos-033 cycle-01 (parallel-merge-reservations)

## Estado
Specs trabajadas en paralelo se integran sin resolver registros a mano: merge drivers de git por id
para los JSON del kit y por fila para la tabla de `context/constitution.md`; reserva de ids `EP-`/`COMP-`
por app y de prefijo de migración por spec (`sdd/reservations.json`, chequeada por `sdd:validate`);
`sdd:fix` abre y cierra un fix en un paso. Versión 0.25.0.

## Estructura
- `templates/sdd/scripts/lib/registry-format.mjs`: formato canónico (`JSON.stringify(doc, null, 2) + '\n'`).
- `templates/sdd/scripts/lib/registry-merge.mjs` + `sdd-merge.mjs` (`driver json|constitution|generated`,
  `install`, `status`); patrones anclados en `templates/sdd/.gitattributes`; `setup-agents.sh/.ps1` los
  registran; `harness configure merge-drivers` (`src/commands/configure/merge-drivers.ts`).
- `templates/sdd/scripts/lib/reservations.mjs` + `sdd-reserve.mjs` (`reserve`, `release`, `prune`, `list`),
  `schemas/reservations.schema.json`, sección 12d del validador; `reservations.json` es dato en `kit-manifest.ts`.
- `templates/sdd/scripts/sdd-fix.mjs` (alta y `close`, reusa `parseTaskRequest`/`buildUsage`).
- Scripts `sdd:merge-drivers`, `sdd:reserve`, `sdd:fix` en `templates/nx-workspace/package.json`.

## Dependencias
Sin dependencias nuevas.

## Qué sigue
Studio no usa todavía estos comandos (spec-e-burgos-034). El consumo real de los subagentes sigue siendo
estimado: propuesta en un issue.
