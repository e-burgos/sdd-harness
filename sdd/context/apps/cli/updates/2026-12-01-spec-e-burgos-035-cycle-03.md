# apps/cli — spec-e-burgos-035 cycle-03 (sdd-mcp: skill sdd-kit y agentes)

## Estado
Skill `skills/sdd-kit/` (SKILL.md + 8 playbooks de situación + 8 de rol): cada paso con la tool MCP, su `pnpm` y qué
devuelve. Agentes, skills de rol y prompts apuntan a `roles/<rol>.md` en vez de llevar recetas de comandos; el
arquitecto toma ids de la reserva; el reviewer cierra con `--closing`, `sdd:reserve prune` y `sdd:fix close`; el
steward rutea MCP, reservas, drivers y formato. La regla cero de los tres núcleos anuncia el kit, el MCP y la skill.
`pnpm sdd:merge-drivers` sin subcomando instala y acepta `status`. `sdd-kit.spec.ts` cruza skill ↔ catálogo ↔ package.json.

## Advertencias
- La medición (artifacts/context-measure.md del ciclo) da +0.5–1.2 KB por rol: los roles ahora conocen los comandos
  nuevos. El ahorro esperado viene de usar `sdd_status`/`sdd_context` en vez de leer registros completos, que esta
  medición no captura: medirlo con un ciclo real.
