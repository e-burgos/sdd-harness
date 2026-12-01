# spec-e-burgos-035-sdd-mcp — cycle-03 · architect

## A-01 Skill `skills/sdd-kit/` (kit-owned, `SKILL.md` en MAYÚSCULA)
- `SKILL.md` (≤ 8 KB): frontmatter `name: sdd-kit`, `description` que dispara ante specs/ciclos/fixes/registros/kit;
  cuerpo = qué es el kit en 5 líneas, cómo elegir MCP o `pnpm`, índice de playbooks y reglas transversales (gates, una
  unidad por sesión, nunca rodear un rechazo).
- `playbooks/<situación>.md` y `roles/<rol>.md` (archivos chicos, se leen a pedido). Formato de paso:
  `1. sdd_fix_open {spec, title, type, severity} · pnpm sdd:fix <spec> "<título>" --type … --severity … → id + SDD-BIND`.
- La skill no repite el contenido de las reglas (`dual-harness/rules/*`): las nombra.

## A-02 Agentes, skills de rol y prompts
- `agents/sdd-*.agent.md`, `skills/sdd-{orchestrator,architect,planner,reviewer,implementor-*,steward,data-schemas,
  file-structure,hermes}/SKILL.md` y `prompts/*.prompt.md`: se reemplazan bloques de comandos por «Operación: skill
  `sdd-kit` → `roles/<rol>.md`» donde el texto sea solo receta de comandos. Lo que es regla de rol (qué decide, qué
  documento escribe, criterios de calidad) se queda. Arquitecto: ids `EP-`/`COMP-` desde la reserva de la spec
  (`sdd_reserve_list`) o, sin reserva, el próximo libre — nunca máximo + 1 a ciegas. Reviewer: cierre con
  `sdd_validate {closing}`, `sdd_reserve_prune`, fixes con `sdd_fix_close`. Steward: ruta de entrada para MCP
  (`pnpm sdd:mcp --status|--install`), reservas, fixes, drivers y formato en su tabla de ruteo y en su status.
- Los archivos del kit no se generan desde el catálogo; el test de A-04 garantiza coherencia.

## A-03 Regla cero
- Una línea dentro del bloque `regla-cero` de los tres núcleos (mismo texto). `CORE_BYTE_CAP` (6000) se respeta; si no
  entra, se compacta texto del propio bloque sin perder reglas. El hook (cycle-02) ya agrega el estado real.

## A-04 Pruebas
- `sdd-kit.spec.ts`: frontmatter válido; toda tool `sdd_*` y todo `pnpm sdd:*` mencionado existe en `commands.json` /
  `package.json` del kit; todo comando del catálogo aparece en algún playbook; tamaños bajo tope.
- `setup-agents` expone `sdd-kit` en `.claude/skills` y demás superficies (integración existente, un caso nuevo).
- Test existente de tamaño de núcleo y de rules (12.000) siguen verdes.
