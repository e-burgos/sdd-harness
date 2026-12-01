# FIX-e-burgos-023 — Hallazgos de la revisión adversarial del PR #97 (v0.25.0)

## Problema

La revisión adversarial del PR #97 reprodujo nueve bloqueantes (pérdida de datos en sdd:fix/sdd:reserve y en los merge drivers, regresiones de sdd:verify --maxWorkers, atadura por lectura, ejecución fuera de los proyectos conocidos en el MCP, carreras sin lock, instalación de máquina concurrente y TOML de Codex) más hallazgos medios y bajos; además se revisa la compatibilidad con Gemini CLI y sus modelos actuales. Detalle en examples/review-pr97/INFORME.md.

## Solución aplicada

Siete áreas, cada una con tests que reproducen el hallazgo (fallan contra el código anterior):

- **Registros (`sdd-fix.mjs`, `sdd-reserve.mjs`, `lib/reservations.mjs`, `lib/registry-io.mjs`):** un registro no
  parseable sale con exit 2 sin escribir; lock en el directorio común de git; la reserva se amplía; prefijo de
  migración por app; autor desde `--author` / `github.user` / `user.name`; `--flag=valor`; ids de fix de 3 o 4
  dígitos en los cinco schemas.
- **Merge drivers (`sdd-merge.mjs`, `lib/registry-merge.mjs`):** `constitution.md` cae al merge de texto cuando
  perdería filas; los arrays sin identidad dan conflicto en vez de duplicar o revivir; identidad `spec`+`app` en
  reservas; ruta del driver entre comillas y `git merge-file` si falta `node`; `status` con estado por driver.
- **Verify, formato y validador (`lib/verify.mjs`, `sdd-verify.mjs`, `sdd-format.mjs`, `validate-sdd.mjs`,
  `prettier-ignore.generator.ts`):** no se inyecta `--maxWorkers` en `--runInBand`, subshells ni pipes; `--init`
  siembra el tope; `SDD_MAX_WORKERS` se lee y no se pisa `NX_PARALLEL`; reuso por comandos declarados;
  `sdd:format` saltea archivos con pérdida; heurística de `plan.md` con `every` y borde de identificador.
- **Servidor MCP (`lib/mcp-*.mjs`, `commands.json`):** `project` solo resuelve a proyectos conocidos; unión de
  catálogos sin proyecto por defecto; árbol de procesos detenido en timeout y cancelación; JSON solo en
  `structuredContent`; `tools/list` de 21.545 a 19.062 bytes.
- **Instalación de máquina (`lib/mcp-machine.mjs`, `lib/mcp-user-harness.mjs`, `lib/mcp-register.mjs`):** lock y
  temporal único por proceso; «kept» exige copia completa; escáner TOML de Codex que no escribe ante formas
  ajenas; `claude` con el home redirigido; semver de prerelease.
- **Mod de Claude Code y Studio (`skills/sdd-mod`, `apps/studio-bridge`, `libs/studio-protocol`, `apps/studio`):**
  solo atan las tools con `binds`; marca de otro repo rechazada; `project` fuera del workspace se trata como
  escritura; mutex por repo; argumentos como un solo token; timeout del catálogo.
- **Gemini CLI y Antigravity:** hook `SessionStart` de regla cero para Gemini CLI; MCP `sdd` registrado en
  `.agents/mcp_config.json` y `~/.gemini/config/mcp_config.json`; tiers mapeados a los alias de la CLI.

Sin arreglar, a propósito: `-X theirs` y las etiquetas en rebase de los merge drivers; `--parallel` de nx sobre
una sola app no limita los workers de vitest; no se generan subagentes nativos de Gemini.

### Archivos modificados

- `apps/cli/CHANGELOG.md`
- `apps/cli/src/generators/__tests__/prettier-ignore.generator.spec.ts`
- `apps/cli/src/generators/__tests__/registry-merge.spec.ts`
- `apps/cli/src/generators/__tests__/rule-zero.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-fix.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-mcp-machine.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-mcp-setup.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-mcp.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-merge.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-mod.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-reserve.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd-verify.integration.spec.ts`
- `apps/cli/src/generators/__tests__/sdd.generator.verify-seed.integration.spec.ts`
- `apps/cli/src/generators/__tests__/validate-noise.integration.spec.ts`
- `apps/cli/src/generators/prettier-ignore.generator.ts`
- `apps/cli/src/utils/__tests__/mcp-catalog.spec.ts`
- `apps/cli/src/utils/__tests__/mcp-machine.spec.ts`
- `apps/cli/src/utils/__tests__/reservations.spec.ts`
- `apps/cli/src/utils/__tests__/verify-workers.spec.ts`
- `apps/cli/src/utils/__tests__/verify.spec.ts`
- `apps/cli/templates/sdd/commands.json`
- `apps/cli/templates/sdd/documentation/en/HOW-TO-USE-SDD.md`
- `apps/cli/templates/sdd/documentation/en/README.md`
- `apps/cli/templates/sdd/documentation/es/HOW-TO-USE-SDD.md`
- `apps/cli/templates/sdd/documentation/es/README.md`
- `apps/cli/templates/sdd/dual-harness/rules/sdd-execution.md`
- `apps/cli/templates/sdd/dual-harness/rules/sdd-model-budget.md`
- `apps/cli/templates/sdd/schemas/api.schema.json`
- `apps/cli/templates/sdd/schemas/commands.schema.json`
- `apps/cli/templates/sdd/schemas/components.schema.json`
- `apps/cli/templates/sdd/schemas/db-schema.schema.json`
- `apps/cli/templates/sdd/schemas/fixes.schema.json`
- `apps/cli/templates/sdd/scripts/lib/mcp-catalog.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-exec.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-machine.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-projects.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-register.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-server.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-status.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-tools.mjs`
- `apps/cli/templates/sdd/scripts/lib/mcp-user-harness.mjs`
- `apps/cli/templates/sdd/scripts/lib/registry-merge.mjs`
- `apps/cli/templates/sdd/scripts/lib/reservations.mjs`
- `apps/cli/templates/sdd/scripts/lib/verify-lease.mjs`
- `apps/cli/templates/sdd/scripts/lib/verify.mjs`
- `apps/cli/templates/sdd/scripts/mcp-config.mjs`
- `apps/cli/templates/sdd/scripts/rule-zero-hook.mjs`
- `apps/cli/templates/sdd/scripts/sdd-fix.mjs`
- `apps/cli/templates/sdd/scripts/sdd-format.mjs`
- `apps/cli/templates/sdd/scripts/sdd-mcp-setup.mjs`
- `apps/cli/templates/sdd/scripts/sdd-mcp.mjs`
- `apps/cli/templates/sdd/scripts/sdd-merge.mjs`
- `apps/cli/templates/sdd/scripts/sdd-reserve.mjs`
- `apps/cli/templates/sdd/scripts/sdd-verify.mjs`
- `apps/cli/templates/sdd/scripts/setup-rtk.mjs`
- `apps/cli/templates/sdd/scripts/validate-sdd.mjs`
- `apps/cli/templates/sdd/skills/sdd-mod/hooks/.src/sdd.ts`
- `apps/documentation/src/data/content.en.ts`
- `apps/documentation/src/data/content.ts`
- `apps/documentation/src/data/usage.en.ts`
- `apps/documentation/src/data/usage.ts`
- `apps/studio-bridge/src/engine/claude-sdk-engine.spec.ts`
- `apps/studio-bridge/src/engine/claude-sdk-engine.ts`
- `apps/studio-bridge/src/engine/fake-engine.ts`
- `apps/studio-bridge/src/engine/sdd-mcp.spec.ts`
- `apps/studio-bridge/src/engine/sdd-mcp.ts`
- `apps/studio-bridge/src/engine/types.ts`
- `apps/studio-bridge/src/server/router.spec.ts`
- `apps/studio-bridge/src/server/router.ts`
- `apps/studio-bridge/src/sessions/sdd-tool-access.spec.ts`
- `apps/studio-bridge/src/sessions/sdd-tool-access.ts`
- `apps/studio-bridge/src/sessions/session-manager.spec.ts`
- `apps/studio-bridge/src/sessions/session-manager.ts`
- `apps/studio-bridge/src/sessions/thread-link.spec.ts`
- `apps/studio-bridge/src/sessions/thread-link.ts`
- `apps/studio-bridge/src/workspace/mcp-runner.spec.ts`
- `apps/studio-bridge/src/workspace/parallel-catalog.contract.spec.ts`
- `apps/studio-bridge/src/workspace/parallel-runner.spec.ts`
- `apps/studio-bridge/src/workspace/parallel-runner.ts`
- `apps/studio-bridge/src/workspace/script-runner.ts`
- `apps/studio/src/components/modules/kit/KitParallelView.tsx`
- `apps/studio/src/components/modules/parallel-module.spec.tsx`
- `apps/studio/src/lib/i18n/modules/parallel.ts`
- `libs/studio-protocol/src/parallel.spec.ts`
- `libs/studio-protocol/src/parallel.ts`
- `apps/cli/templates/sdd/scripts/lib/registry-io.mjs`
- `apps/studio-bridge/src/workspace/repo-lock.spec.ts`
- `apps/studio-bridge/src/workspace/repo-lock.ts`
- `apps/studio-bridge/src/workspace/script-runner.spec.ts`
- `apps/studio-bridge/src/workspace/worktrees.spec.ts`
- `apps/studio-bridge/src/workspace/worktrees.ts`
