# FIX-e-burgos-024 — Tests del puente de Studio dependían de la identidad de git del runner

## Problema

Tres tests de parallel-runner.spec.ts abren un fix sin --author. Desde FIX-e-burgos-023 sdd:fix ya no toma el autor de la spec, así que en el runner de CI (sin github.user ni user.name) fallan con «cannot tell the author». El CI del PR #97 quedó en rojo.

## Solución aplicada

### Archivos modificados

- `apps/studio-bridge/src/workspace/parallel-runner.spec.ts`
