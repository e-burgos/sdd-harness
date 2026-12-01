# spec-e-burgos-035-sdd-mcp — cycle-02 · architect

> Instalación de máquina, registro a nivel usuario y chequeo. Todo en el kit (`apps/cli/templates/sdd/scripts/`)
> más la CLI (`apps/cli/src/`). Sin dependencias nuevas. **Regla dura:** todo acceso al home pasa por
> `machineHome()` (`SDD_HARNESS_HOME` › `~/.sdd-harness`) y `userHome()` (`SDD_USER_HOME` › `os.homedir()`); los
> tests siempre los apuntan a tmpdir y nunca escriben el home real.

## B-01 Máquina (`lib/mcp-machine.mjs`)
- Estructura: `<machineHome>/config.json` `{ "$schema"?, "user_registration": "accepted"|"declined"|null,
  "decided_at"?: ISO, "server_version"?: string }`; `<machineHome>/mcp/server/` (copia de `sdd-mcp.mjs` y de los
  `lib/*.mjs` que importa, transitivamente, calculada leyendo los `import` relativos); `<machineHome>/projects.json`
  `{ "projects": [{ "name", "path", "kit_version", "last_seen" }] }`. JSON siempre con `canonicalJson`.
- `installServer(fromScriptsDir)`: copia si no hay servidor o si `kit_version` de origen > instalada (comparación
  semver numérica); escribe a `server.tmp/` y renombra (atómico); devuelve `{ action: installed|upgraded|kept }`.
- Cuando corre desde la máquina, `sdd-mcp.mjs` no tiene repo propio: la resolución de proyecto (cycle-01) ya contempla
  cwd, `*_PROJECT_DIR` y `projects.json`; `tools/list` sin proyecto resoluble expone solo `sdd_projects` y `sdd_status`
  (que entonces lista proyectos) y el resto pide `project`.
- `recordProject(repo)`: upsert por `path` real (`realpath`), nombre de `global.json → project`, versión de `kit.json`.
  `knownProjects()` descarta rutas sin `sdd/global.json`.

## B-01 Arneses de usuario (`lib/mcp-user-harness.mjs`)
Entrada: `{ command: process.execPath o "node", args: [<machineHome>/mcp/server/sdd-mcp.mjs] }`. Por arnés,
`detect()` (¿está en la máquina?) y `register()`/`unregister()`/`state()`:
- **Claude Code:** presente si `claude` está en PATH. `claude mcp add --scope user sdd -- node <server>` /
  `claude mcp remove --scope user sdd`; estado con `claude mcp get sdd` (scope user). Nunca editar `~/.claude.json` a
  mano. (Tests: binario `claude` falso en un PATH temporal.)
- **Gemini CLI / Antigravity:** presente si existe `<userHome>/.gemini/`. `<userHome>/.gemini/settings.json →
  mcpServers.sdd` con `planUpsert`/`writeMcpConfig` de `mcp-config.mjs`.
- **VS Code (Copilot):** presente si existe el directorio de usuario (`darwin`: `Library/Application
  Support/Code/User`, `linux`: `.config/Code/User`, `win32`: `%APPDATA%/Code/User`; también `Code - Insiders`).
  `mcp.json → servers.sdd` con `type: "stdio"`.
- **Codex CLI:** presente si existe `<userHome>/.codex/`. `config.toml`: si no hay `[mcp_servers.sdd]`, se agrega al
  final un bloque `[mcp_servers.sdd]\ncommand = "node"\nargs = ["<server>"]` (TOML mínimo, rutas escapadas); quitar
  borra solo ese bloque. Archivo ilegible ⇒ aviso, no se toca.
Cada operación devuelve `{ harness, state: registered|missing|absent|broken, detail? }` y nunca lanza.

## B-01 `sdd-mcp-setup.mjs` (extiende cycle-01)
- `--install`: decisión `accepted`, `installServer`, registra en todos los arneses presentes, `recordProject`.
- `--uninstall`: desregistra, borra `<machineHome>/mcp/`, decisión `declined`. No toca el registro de proyecto.
- `--repair` (lo corre `setup-agents` junto con `--project --quiet`): si la decisión es `accepted`, hace lo de
  `--install` sin preguntar; si es `null` o `declined`, nada de máquina.
- `--decision accepted|declined`: la guarda (lo usa la CLI tras preguntar).
- `--status [--json]`: suma `machine: { decision, server_version, installed }`, `user: [{ harness, state }]`,
  `projects: N`. Exit 0 si el servidor de proyecto responde; 1 si el interruptor está prendido y no responde.

## B-02 Regla cero y validador
- `rule-zero-hook.mjs`: después del bloque, una línea calculada **solo leyendo archivos** (sin procesos ni red):
  `MCP sdd: proyecto ✓|✗ · máquina ✓ v<x>|✗|rechazado · playbooks: skill sdd-kit`, más `→ pnpm sdd:mcp --install`
  cuando la máquina está `null`. Con `sdd_mcp` apagado, la línea dice `MCP sdd: apagado (pnpm sdd:mcp --enable)`.
  Mantener el contrato del hook: nunca falla, nunca ruidoso.
- `validate-sdd.mjs`: un `warn` si `sdd_mcp` está prendido y falta la entrada en algún archivo de arnés existente del
  repo (`pnpm sdd:mcp --project`). Nada sobre la máquina (CI no la tiene).

## B-02 CLI
- `harness mcp install|status|uninstall` (`src/commands/mcp/`): corre `sdd-mcp-setup.mjs` del repo actual si existe;
  si no, el de `getTemplatesDir()/sdd/scripts/` con `--install` copiando desde ahí (funciona fuera de un repo).
- Pregunta única: en `init` y `update sdd`, si `stdin` es TTY, no hay `-y` y la decisión es `null`, `@clack/prompts`
  `confirm` («¿Instalar el MCP sdd en esta máquina para usar el kit desde cualquier agente?…») ⇒ `--decision` y, si
  acepta, `--install`. Sin TTY o con `-y`: no pregunta.

## B-03 Pruebas
- Unitarias de `mcp-machine` y `mcp-user-harness` con `SDD_HARNESS_HOME`/`SDD_USER_HOME` en tmpdir, PATH con un `claude`
  falso que registra sus argumentos, TOML de Codex con y sin bloque.
- Integración: `--install` → `--status` → `setup-agents` repara un arnés borrado → `--uninstall`; servidor de máquina
  resolviendo dos proyectos desde un cwd fuera de ambos; hook con cada estado; CLI `harness mcp status` fuera de un
  repo; pregunta única (mock de `@clack/prompts`) que no se repite.
