# FIX-e-burgos-022 — sdd:verify con límite de workers

> Tipo: IMPROVEMENT · Severidad: medium · Repo-level · Autor: e-burgos · 2026-12-01

## Problema

sdd:verify corre la suite entera sin límite y bloquea una Mac de 16 GB; hace falta --maxWorkers y un tope por defecto configurable.

## Solución aplicada

`sdd:verify --maxWorkers N` con tope en `global.json → verify.max_workers` o la mitad de los núcleos; marcador `{max_workers}`, `--maxWorkers` para `vitest`/`jest` directos y `--parallel` para `nx run-many|affected`, env `SDD_MAX_WORKERS`/`NX_PARALLEL`, aviso de una línea para los comandos que no se pueden acotar; el resultado guarda `max_workers`.

### Archivos modificados

- `apps/cli/templates/sdd/scripts/sdd-verify.mjs`
- `apps/cli/templates/sdd/scripts/lib/verify.mjs`
- `apps/cli/templates/sdd/schemas/global.schema.json`
- `apps/cli/templates/sdd/dual-harness/rules/sdd-execution.md`
- `apps/cli/src/utils/__tests__/verify-workers.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-verify.integration.spec.ts`
- `apps/cli/CHANGELOG.md`
- `apps/cli/package.json`
- `apps/cli/src/version.ts`
