# FIX-e-burgos-020 — Avisos permanentes de sdd:validate: lite con contratos, bloques de specs cerradas y journal

> Tipo: IMPROVEMENT · Severidad: medium · Repo-level · Autor: e-burgos · 2026-12-01

## Problema

Tres avisos de sdd:validate salen en cada corrida y tapan los nuevos: ciclo lite que creó tablas/endpoints (aunque plan.md lo justifique), bloques con más de 4 tasks / 12 SP en ciclos cerrados y el umbral del journal.

## Solución aplicada

`validate-sdd.mjs`: el aviso de ciclo lite con tablas/endpoints calla si la sección de decisiones técnicas del `plan.md` los nombra; el de bloque sobre el tope no sale para ciclos cerrados; el umbral del journal es una línea `ℹ` fuera de los avisos y vuelve a ser aviso con `--closing`, que ahora piden `sdd-context.md` y el prompt de revisión.

### Archivos modificados

- `apps/cli/templates/sdd/scripts/validate-sdd.mjs`
- `apps/cli/templates/sdd/dual-harness/rules/sdd-context.md`
- `apps/cli/templates/sdd/prompts/review-cycle.prompt.md`
- `apps/cli/src/generators/__tests__/validate-noise.integration.spec.ts`
