# spec-e-burgos-035-sdd-mcp — cycle-01 · functional

> Historias del ciclo (catálogo y servidor). Las de instalación, skill y Studio son de cycle-02..04.

## US-2 — Operación tipada
Como agente (de cualquier arnés) quiero operar el kit con tools tipadas para no armar flags por shell.
- CA-2.1 `tools/list` devuelve una tool por comando del catálogo, con `inputSchema` JSON Schema y una descripción
  que dice si escribe registros.
- CA-2.2 `tools/call` con argumentos válidos ejecuta el script del repo (sin shell) y devuelve su JSON como
  `structuredContent` y como texto; exit 0 ⇒ `isError: false`; exit 1 ⇒ `isError: true` con la salida; exit 2 ⇒
  error de argumentos.
- CA-2.3 Argumentos inválidos (tipo, enum, requerido, valores que empiezan con `-`, rutas con `..`) se rechazan antes
  de ejecutar.
- CA-2.4 Lo que hoy se hace con `pnpm sdd:use|gate|task|fix|reserve|validate|verify|format|merge-drivers|pack` tiene
  su tool.

## US-4 — Varios proyectos
Como agente fuera del repo quiero listar los proyectos con kit y operar uno.
- CA-4.1 `sdd_projects` lista los proyectos conocidos (cwd, `CLAUDE_PROJECT_DIR`/`GEMINI_PROJECT_DIR` y el registro
  de máquina si existe) con nombre (de `sdd/global.json`), ruta y versión del kit.
- CA-4.2 Toda tool acepta `project` (ruta o nombre); sin él, usa el proyecto de la sesión; si es ambiguo, error que
  lista los candidatos.
- CA-4.3 Un proyecto se lee con **su** catálogo: dos repos con kits distintos exponen las tools de cada uno.

## US-5 — Contexto mínimo
Como actor del kit quiero pedir solo el contexto de mi unidad.
- CA-5.1 `sdd_status` devuelve en pocas líneas: proyecto, versión del kit, perfil, unidades abiertas (ciclos y fixes
  con su flow/tipo y worktree), reservas abiertas y salud (validate/format/drivers en una línea cada uno).
- CA-5.2 `sdd_context {role, spec, cycle?, unit?}` devuelve el paquete de contexto de `sdd:pack` para ese rol y unidad.
- CA-5.3 Resources `sdd://<proyecto>/{global,specs,fixes,reservations}` y
  `sdd://<proyecto>/specs/<spec>/cycles/<cycle>` de solo lectura.

## US-6 — Ataduras coherentes
Como dev quiero que operar por MCP o por shell ate la sesión igual.
- CA-6.1 El mod de Claude Code ata la sesión tras `pnpm sdd:fix` (hoy no: bug de 0.25.0).
- CA-6.2 El mod ata la sesión tras `mcp__sdd__sdd_use`, `mcp__sdd__sdd_gate` y `mcp__sdd__sdd_fix_open` leyendo la
  marca `SDD-BIND` del resultado.

## Registro de proyecto (D-03, parte proyecto)
- CA-R.1 `setup-agents` registra `sdd` en `.mcp.json`, `.vscode/mcp.json` y `.gemini/settings.json` del repo con
  `node sdd/scripts/sdd-mcp.mjs`, sin pisar otras entradas (misma lógica que tucu-ui/video-maker), si
  `tools.json → sdd_mcp` no está apagado.
