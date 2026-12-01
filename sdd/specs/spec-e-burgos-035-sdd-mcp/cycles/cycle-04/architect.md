# spec-e-burgos-035-sdd-mcp — cycle-04 · architect

## A-01 Puente — servidor y prefijo (`apps/studio-bridge/src/engine/`)
- `sddMcpServer(root)` (nuevo, `engine/sdd-mcp.ts`): `{ type: 'stdio', command: process.execPath, args:
  [<root>/sdd/scripts/sdd-mcp.mjs], env: { CLAUDE_PROJECT_DIR: <root> } }` o `null` si falta el script o el interruptor
  está apagado (`snapshot.tools`).
- `claude-sdk-engine.ts`: `options.mcpServers` = unión de lo que arma `applyClaudeTools` (chrome-devtools) y `sdd`;
  hoy `applyClaudeTools` asigna y pisaría: cambiar a unión. El nombre `sdd` respeta `disabledMcpServers` del dev.
- `stable-prefix.ts`: una línea fija (mismo texto que la regla cero de los núcleos) cuando el servidor está activo.
  El prefijo sigue estable (no lleva estado dinámico) para no romper el caché.

## A-02 Puente — ataduras y permisos (`src/sessions/`)
- `afterTool`: además de Bash, si `toolName` empieza con `mcp__sdd__` y `outcome === 'ok'`, `bindFromOutput` con el
  texto del resultado (la marca `SDD-BIND` viene en su propia línea).
- `canUseTool`: helper `sddToolAccess(toolName, catalog)` ⇒ `read` (catálogo `writes: false` o tools propias de lectura)
  ⇒ allow; `write` ⇒ la política existente para comandos Bash que escriben en este hilo. El catálogo se lee del repo
  abierto (`sdd/commands.json`) con caché invalidado por el watcher.

## A-03 Protocolo y web
- Comandos: `kit.mcp.status` → `KitMcpStatus { enabled, project: {file, state}[], server: {ok, version?, tools?},
  machine: { decision: 'accepted'|'declined'|null, version?, installed }, user: {harness, state}[], projects }`
  (mapeo de `sdd-mcp-setup.mjs --status --json`); `kit.mcp.project` (`--project`), `kit.mcp.repair` (`--repair`),
  `kit.mcp.install` (`--install`), `kit.mcp.decline` (`--decision declined`). Feature `kit-mcp`.
- Web: sección «MCP sdd» en Kit (junto a Paralelo) con el estado y botones; banner único en Kit/Home cuando
  `machine.decision === null` (Instalar → `kit.mcp.install`; Ahora no → `kit.mcp.decline`). i18n es/en.

## A-04 Contrato con el catálogo
- `apps/studio-bridge/src/workspace/parallel-catalog.contract.spec.ts`: lee `apps/cli/templates/sdd/commands.json` y,
  por cada comando que arma `parallel-runner.ts`, verifica script y flags contra las `args` del catálogo.

## A-05 Pruebas
- Unitarias: unión de `mcpServers`, `sddMcpServer`, prefijo con/sin servidor, `sddToolAccess`, ataduras desde MCP,
  mapeo de `kit.mcp.status`.
- Web: vista MCP y banner (una sola vez) con `kit-mcp`; oculto sin la feature.
- Real (TASK-004, orquestador): puente `--local-ui` contra `examples/` en el navegador, y un turno real corto (modelo
  económico) que llama `sdd_status` por MCP desde un hilo de Studio.
