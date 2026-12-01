# apps/studio-bridge — spec-e-burgos-035 cycle-04 (Studio sobre el MCP sdd)

## Estado
Los turnos reciben el MCP `sdd` del repo abierto (`engine/sdd-mcp.ts`, unión con chrome-devtools en `applyClaudeTools`,
respeta `disabledMcpServers`) y el prefijo estable suma la línea «Operar el kit» de la regla cero. `afterTool` ata desde
`mcp__sdd__*`; `sessions/sdd-tool-access.ts` permite sin preguntar las tools de lectura del catálogo y aplica a las que
escriben la política de un Bash que escribe (en modo plan, deniega). `workspace/mcp-runner.ts` atiende `kit.mcp.*` sobre
`sdd-mcp-setup.mjs`; `parallel-catalog.contract.spec.ts` cruza `parallel-runner` con `commands.json`.

## Advertencias
- `kit.mcp.install` registra a nivel usuario con `claude mcp add --scope user`: escribe el `~/.claude.json` real aunque
  `SDD_USER_HOME` apunte a otro lado. Probar la instalación solo con un `claude` falso en el PATH del puente.
