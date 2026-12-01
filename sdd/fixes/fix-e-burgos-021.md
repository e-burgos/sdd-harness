# FIX-e-burgos-021 — Formato canónico de los registros JSON y sdd:format

> Tipo: IMPROVEMENT · Severidad: medium · Repo-level · Autor: e-burgos · 2026-12-01

## Problema

fixes.json no pasa prettier --check y cualquier herramienta que reescribe registros genera diffs enormes: no hay un formato único verificable.

## Solución aplicada

Formato canónico en `lib/registry-format.mjs` (`JSON.stringify(doc, null, 2)` + salto final) y lista de registros en `lib/registry-files.mjs`; `pnpm sdd:format [--check]`; `sdd:validate` avisa en una línea; `ensurePrettierIgnore` suma `sdd/**/*.json` al `.prettierignore` raíz en repos con prettier (instalación, standalone y update). Registros semilla del kit y 5 registros de este repo canonicalizados.

### Archivos modificados

- `apps/cli/templates/sdd/scripts/validate-sdd.mjs`
- `apps/cli/templates/sdd/scripts/lib/registry-format.mjs`
- `apps/cli/templates/sdd/scripts/lib/registry-files.mjs`
- `apps/cli/templates/sdd/scripts/sdd-format.mjs`
- `apps/cli/templates/sdd/templates/nx-workspace/package.json`
- `apps/cli/templates/sdd/api.json`
- `apps/cli/templates/sdd/components.json`
- `apps/cli/templates/sdd/fixes.json`
- `apps/cli/src/generators/prettier-ignore.generator.ts`
- `apps/cli/src/generators/sdd.generator.ts`
- `apps/cli/src/generators/standalone.generator.ts`
- `apps/cli/src/generators/update.generator.ts`
- `apps/cli/src/generators/__tests__/prettier-ignore.generator.spec.ts`
- `apps/cli/src/utils/__tests__/registry-format.spec.ts`
