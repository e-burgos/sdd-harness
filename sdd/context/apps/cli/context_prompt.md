# Context prompt — apps/cli

> Última actualización: consolida spec-e-burgos-033, FIX-e-burgos-020/021/022 y spec-e-burgos-035 cycle-01 (antes: fix-e-burgos-023-001, 024, 025, fix-e-burgos-015) | Fecha: 2026-12-01

> Entry point para agentes y desarrolladores trabajando en `@e-burgos/sdd-harness`.
> Leer este documento antes de modificar cualquier comando, generador o plantilla de la CLI.

## Qué es este subproyecto

La CLI `harness` es la herramienta central del repositorio. Permite inicializar workspaces con SDD, incorporar el arnés a repositorios existentes y actualizar el kit de forma segura.

## Mapa de navegación rápido

- **Punto de entrada de comandos:** `src/cli.ts` (definición con `citty`).
- **Lógica de comandos:** `src/commands/`
  - Creación de workspaces: `commands/init.ts`
  - Adopción de SDD: `commands/configure/sdd.ts` e introspección en `commands/configure/sdd-apps.ts`
  - Actualización segura: `commands/update/sdd.ts`
  - Ideación / Hermes: `commands/idea.ts`
  - Nuevas specs / apps: `commands/add/spec.ts`, `commands/add/app.ts`
  - Catálogo y validación de config (consumidos por Studio): `commands/config/index.ts`, `config/catalog.ts`, `config/validate.ts`
  - GitHub: `commands/github/` y `utils/github.ts`; arranque de Studio desde `init`: `utils/studio-launch.ts`
  - Sesiones, verificación y paquetes de contexto (scripts del kit): `sdd-use.mjs`, `sdd-task.mjs`, `sdd-verify.mjs`, `sdd-pack.mjs` y `lib/{session-registry,task-registry,verify,verify-lease,pack}.mjs` en `templates/sdd/scripts/`; `generators/{project-md,harness-history}.ts`
  - Integraciones opcionales: `utils/tucu-ui-run.ts`, `utils/video-maker-run.ts` (los scripts del kit viven en `templates/sdd/scripts/`)
- **Generadores del sistema:** `src/generators/`
  - Inyección de SDD y dual-harness: `generators/sdd.generator.ts`
  - Actualización segura y manifiesto de hashes: `generators/update.generator.ts`, `generators/kit-manifest.ts`
  - Generación de Nx / Standalone: `generators/workspace.generator.ts`, `generators/standalone.generator.ts`; matriz de Nx 22/23/24 en `generators/versions.ts` y `generators/nx-inferred.ts` (Nx ≥ 24 sin executors: plugins inferidos); migración de Nx del lado del usuario: skill y script `sdd:nx-migrate` del kit
  - Generación de aplicaciones y blueprints: `generators/app.generator.ts`, `utils/blueprint.ts`
- **Plantilla canónica del kit:** `templates/sdd/` (¡se publica verbatim a npm!).

- **Specs en paralelo (kit):** merge drivers de registros (`scripts/sdd-merge.mjs` + `lib/registry-merge.mjs`, patrones en `templates/sdd/.gitattributes`, `harness configure merge-drivers`), reservas de ids (`sdd-reserve.mjs` + `lib/reservations.mjs`, `reservations.json` es dato), `sdd-fix.mjs` (alta y `close`), formato canónico (`lib/registry-format.mjs`, `sdd-format.mjs`, `ensurePrettierIgnore` en `src/generators/prettier-ignore.generator.ts`), avisos de `validate-sdd.mjs` con `--closing` y `sdd-verify.mjs --maxWorkers` (`global.json → verify.max_workers`).
- **MCP `sdd` (kit):** catálogo único `templates/sdd/commands.json` (+ schema) y servidor `scripts/sdd-mcp.mjs` (stdio, `lib/mcp-*.mjs`) con una tool por comando más `sdd_projects`, `sdd_status`, `sdd_context` y resources; `sdd-mcp-setup.mjs` registra el proyecto en los arneses (interruptor `tools.json → sdd_mcp`). Todo comando nuevo del kit entra al catálogo: el test de contrato cruza catálogo, `--help` y `package.json`.

## Flujo de trabajo y validación

Al modificar código en `apps/cli`:
1. Ejecutar typecheck: `pnpm --filter @e-burgos/sdd-harness typecheck`
2. Correr tests unitarios y de integración: `pnpm --filter @e-burgos/sdd-harness test`
3. Si se tocan generadores de workspace o SDD, correr suites de integración específicas:
   - `pnpm --filter @e-burgos/sdd-harness test src/generators/__tests__/sdd.generator.integration.spec.ts`
   - `pnpm --filter @e-burgos/sdd-harness test src/generators/__tests__/update.generator.spec.ts`
   - `pnpm --filter @e-burgos/sdd-harness test src/generators/__tests__/rule-zero.integration.spec.ts`
4. Reconstruir el bundle: `pnpm --filter @e-burgos/sdd-harness build`

## Advertencias críticas para agentes

- **NO alterar `sdd/` para solucionar bugs del producto:** `sdd/` en la raíz es la instalación local. El producto vive en `apps/cli/templates/sdd/`. Cualquier cambio al kit debe hacerse en `apps/cli/templates/sdd/`.
- **Invariante de portabilidad:** Ningún archivo dentro de `templates/sdd/` puede contener nombres fijos del proyecto o autores; todo debe abstraerse hacia `sdd/global.json`.
- **Pendientes:** al salir Nx 25 entra en la matriz y sale Nx 22 (generación real por mayor antes de publicar); TypeScript 7 cuando typescript-eslint, @nestjs/cli, ts-jest y Nx abran el rango (lista en la skill `nx-migration`); Studio no muestra ataduras a una spec en preparación (las filtra el registro): sumarlas es un ciclo de studio-bridge/studio-protocol; medir el consumo real del primer ciclo despachado con paquetes; el bump a 0.23.0 es del release (hasta entonces `update sdd` imprime el aviso de migración); casos de Windows de tucu-ui en una máquina Windows; spawn real de `harness init --studio` y `harness github protect` contra GitHub real sin probar; la doc de video-maker puede recomendar la app de escritorio cuando publique `~/.video-maker/studio.json`. El CLI de terminal de Claude Code 2.1.123 no carga mods; el motor de escritorio 2.1.317 sí.
- **Consistencia multiplataforma:** La CLI corre en Linux, macOS y Windows. El CI de cada PR corre solo en Ubuntu (FIX-e-burgos-004): la suite de Windows se corre en local antes de un release que toque symlinks, junctions, CRLF o `setup-agents.ps1` (`docs/ci.md`). Cuida paths con barras invertidas (`\\`), permisos de symlinks vs junctions y terminaciones de línea CRLF/LF (verificado en `update.generator.crlf.spec.ts` y `sdd.generator.windows.spec.ts`).
