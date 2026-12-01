# spec-e-burgos-035-sdd-mcp — cycle-01 · architect

> Contrato del catálogo, del servidor MCP y del registro de proyecto. Sin tablas ni endpoints HTTP: el contrato es
> el catálogo (`sdd/commands.json`) y la superficie MCP. Todo vive en el kit (`apps/cli/templates/sdd/`), sin
> dependencias nuevas.

## A-01 Catálogo `sdd/commands.json` (kit-owned) + `schemas/commands.schema.json`

```json
{
  "$schema": "./schemas/commands.schema.json",
  "version": 1,
  "commands": [
    {
      "name": "fix_open",
      "pnpm": "sdd:fix",
      "script": "sdd-fix.mjs",
      "prefix": [],
      "description": "Opens a fix on a spec (open or closed) or repo-level …",
      "writes": true,
      "binds": true,
      "output": "json",
      "args": [
        { "name": "spec", "kind": "positional", "type": "string", "required": true, "pattern": "^(-|[a-z0-9-]+)$", "description": "spec id or slug, - for repo-level" },
        { "name": "title", "kind": "positional", "type": "string", "required": true, "maxLength": 120 },
        { "name": "type", "kind": "flag", "type": "string", "required": true, "enum": ["HOTFIX", "BUGFIX", "FIX", "IMPROVEMENT"] },
        { "name": "approx", "kind": "switch", "type": "boolean" },
        { "name": "files", "kind": "flag", "type": "array", "join": ",", "items": { "type": "string" } }
      ]
    }
  ]
}
```

- `name` → tool `sdd_<name>`; `script` relativo a `sdd/scripts/`; `prefix` = subcomando fijo (`["close"]`,
  `["release"]`, `["install"]`, `["--check"]`).
- `args[].kind`: `positional` (en orden), `flag` (`--<flag ?? name> <valor>`; `array` se une con `join` o repite el
  flag si no hay `join`), `switch` (`--<name>` si es `true`). `flag` opcional renombra (`tokens_in` → `--tokens-in`).
- `output`: `json` ⇒ el servidor agrega `--json` y parsea stdout; `text` ⇒ devuelve `{ exitCode, output }`.
- `writes`: aparece en la descripción de la tool («writes sdd/ registries») y en `annotations.readOnlyHint=false`.
- `binds`: la salida puede traer `SDD-BIND`; el servidor la deja en el texto (el mod y el puente la leen).
- El schema es estricto (`additionalProperties: false`). Ningún `arg` tipo string acepta valores que empiecen con
  `-` (el servidor lo rechaza aunque el catálogo no lo diga) ni rutas con `..` cuando `format: "path"`.

**Comandos del catálogo inicial** (cada uno con los args de su `--help`): `use`, `gate`, `task_start`, `task_done`,
`fix_open`, `fix_close`, `reserve`, `reserve_release`, `reserve_prune`, `reserve_list`, `validate` (`closing`
switch), `verify`, `format`, `format_check`, `merge_drivers_status`, `merge_drivers_install`, `pack`, `release`,
`rebuild_tasks_index`, `rebuild_catalog`. El `package.json` de la plantilla y el catálogo se cruzan en un test: cada
`pnpm` del catálogo existe en `scripts` y apunta a `script`.

## A-02 Servidor `sdd/scripts/sdd-mcp.mjs` (+ `lib/mcp-server.mjs` puro)

- **Transporte:** stdio, JSON-RPC 2.0, un mensaje por línea. Implementación propia (sin SDK): `initialize`,
  `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/templates/list`,
  `resources/read`. Métodos desconocidos ⇒ `-32601`. `initialize` responde la `protocolVersion` del cliente si está
  en `["2025-11-25","2025-06-18","2025-03-26","2024-11-05"]`, si no la más nueva; `serverInfo: { name: "sdd",
  version: <kit_version del repo o del servidor> }`; `capabilities: { tools: { listChanged: false }, resources: {} }`;
  `instructions`: dos líneas («SDD kit operations… call sdd_status first; playbooks in the sdd-kit skill»).
- **Logs** solo a stderr. stdout es exclusivo del protocolo.
- **Resolución de proyecto** (`lib/mcp-projects.mjs`): candidatos = argumento `project` (ruta absoluta o nombre de
  `global.json → project`), `CLAUDE_PROJECT_DIR`, `GEMINI_PROJECT_DIR`, cwd del proceso (subiendo hasta encontrar
  `sdd/global.json`), el repo donde vive el script (si corre desde `sdd/scripts/`) y `~/.sdd-harness/projects.json`
  si existe (lo escribe cycle-02). Válido = carpeta con `sdd/global.json` y `sdd/scripts/`. Sin `project` y con un
  único candidato de sesión, ese; si no, error `-32602` con la lista.
- **tools/list:** se arma con el catálogo del proyecto por defecto (o el del servidor si no hay proyecto) + tools
  propias: `sdd_projects`, `sdd_status`, `sdd_context`. Cada tool del catálogo suma `project` opcional al schema.
- **tools/call:** valida contra el schema derivado (validador propio mínimo: type, enum, pattern, maxLength,
  required, items, minimum/maximum), arma argv, corre `execFile(process.execPath, [script, ...argv], { cwd: repo,
  timeout: 120 s (verify: 30 min), maxBuffer 16 MB, env: {...process.env, NO_COLOR: 1} })`. Resultado:
  `content: [{ type: "text", text }]`, `structuredContent` (JSON del script o `{ exitCode, output }`), `isError`
  según exit (0 ⇒ false). Exit 2 ⇒ `isError: true` con el mensaje de uso. Nunca lanza: un fallo de spawn es
  `isError: true`.
- **sdd_status:** sin ejecutar `validate` completo: lee `global.json`, `specs/index.json`, `fixes.json`,
  `reservations.json`, `kit.json`, ciclos `in-progress` (todos los worktrees vía `git worktree list`), estado de
  drivers (`sdd-merge status --json`) y formato (`sdd-format --check --json`). Salida ≤ 40 líneas.
- **sdd_context:** `{ role, spec, cycle?, unit? }` ⇒ `sdd-pack.mjs <spec> <cycle> <role> [unit] --json`; devuelve
  el texto del paquete y sus stats.
- **Resources:** `sdd://<name>/global`, `/specs`, `/fixes`, `/reservations` y la plantilla
  `sdd://<name>/specs/{spec}/cycles/{cycle}` (cycle.json + tasks.json + documentos del flow). `mimeType`
  `application/json` o `text/markdown`. Solo lectura, rutas resueltas con chequeo de que quedan dentro del repo.

## A-03 Registro de proyecto (`setup-agents` + `sdd-mcp-setup.mjs --project`)
- Entrada `sdd` en `.mcp.json` (`mcpServers`), `.vscode/mcp.json` (`servers`, `type: "stdio"`) y
  `.gemini/settings.json` (`mcpServers`): `{ "command": "node", "args": ["sdd/scripts/sdd-mcp.mjs"] }`, con
  `planUpsert`/`writeMcpConfig` de `mcp-config.mjs` (no pisa otras entradas; archivo roto ⇒ aviso y sigue).
- Interruptor `tools.json → sdd_mcp: { enabled: boolean }` (schema aditivo, opcional; ausente = prendido).
  `setup-agents.sh/.ps1` corren `node sdd/scripts/sdd-mcp-setup.mjs --project --quiet` sin poder fallar.
- `sdd-mcp-setup.mjs` en este ciclo: `--project` (registrar/quitar según el interruptor) y `--status --json`
  (registrado en qué archivos, `initialize` real contra `sdd-mcp.mjs` con timeout 5 s). La parte de máquina es cycle-02.

## A-04 Mod de Claude Code (`skills/sdd-mod/hooks/.src/sdd.ts`)
- `BIND_COMMAND` suma `sdd:fix|sdd-fix`.
- Nuevo: un `tool.call` exitoso cuyo nombre empieza con `mcp__sdd__` y cuyo resultado contiene `SDD-BIND` ata la
  sesión igual que `bindFromCommand` (misma función de parseo y worktree). Specs en `sdd-mod.spec.ts`.
- El gate de edición no cambia: escribir registros por MCP lo hace el script, no una edición del agente.

## A-05 Frontera kit/data y publicación
- `commands.json`, `schemas/commands.schema.json`, `scripts/sdd-mcp*.mjs`, `scripts/lib/mcp-*.mjs`: kit-owned.
- `rebuild-catalog` incluye el schema nuevo; `validate-sdd` valida `commands.json` contra su schema y avisa (una
  línea) si un `pnpm` del catálogo falta en el `package.json` raíz.
- Script `sdd:mcp` en la plantilla de `package.json` (`node sdd/scripts/sdd-mcp-setup.mjs`).

## A-06 Pruebas
- Unitarias: derivación de schema y armado de argv por comando; validador; resolución de proyecto.
- Contrato: cada comando del catálogo contra el `--help` real de su script (flags existen) y contra `package.json`.
- Integración (workspace con `generateSDD`, `skipIf(win32)`): sesión MCP real por stdio (initialize → tools/list →
  tools/call `sdd_fix_open` → `sdd_fix_close` → `sdd_validate`), error de argumentos, `sdd_projects` con dos repos de
  catálogos distintos, `sdd_status`, `sdd_context`, `resources/read`, registro de proyecto idempotente.
- Mod: ataduras desde `pnpm sdd:fix` y desde `mcp__sdd__sdd_fix_open`.
