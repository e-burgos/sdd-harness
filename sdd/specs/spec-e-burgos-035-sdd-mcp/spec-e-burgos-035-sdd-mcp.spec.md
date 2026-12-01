# SPEC-e-burgos-035: MCP `sdd` y skill `sdd-kit` — el kit operable y entendido desde cualquier agente

> Estado: **draft** (diseño para aprobar). Depende de spec-e-burgos-034. Flow propuesto: **full**: el MCP es un
> contrato que consumen todos los arneses, Studio y los repos de los usuarios.

## Resumen ejecutivo
Hoy un agente solo sabe operar el kit si alguien le copió los comandos en su archivo de rol, y esos textos se
desactualizan: después de 033/034, casi ningún agente conoce `sdd:reserve`, `sdd:fix`, los merge drivers ni
`sdd:format`, y el mod no ata la sesión con `sdd:fix`. Cada arnés (Claude Code, Copilot, Gemini/Antigravity,
Codex, Studio) arma su propio entendimiento leyendo archivos completos, con costo de contexto en cada sesión.

Esta spec convierte el kit en algo que **cualquier agente descubre y opera igual**:
1. un **MCP `sdd`** local, siempre disponible en la máquina, con tools tipadas sobre los scripts del kit;
2. un **catálogo único** de comandos del que salen el MCP, los scripts de `package.json`, la skill y los contratos de Studio;
3. una **skill `sdd-kit`** con playbooks por rol que reemplaza las listas de comandos copiadas en cada agente;
4. la **regla cero** anuncia el kit y el MCP al arrancar cada sesión, y el kit **verifica, instala o reconecta** el MCP solo;
5. **Studio** usa el mismo MCP para sus agentes y el mismo catálogo para sus contratos.

## Historias de usuario
- **US-1 — Descubrimiento.** Cualquier agente que abre un repo con el kit sabe, desde el primer mensaje, que hay un
  kit SDD, que existe el MCP `sdd` (o el fallback `pnpm sdd:*`) y dónde están sus playbooks.
  CA: la línea de la regla cero (y el hook `SessionStart` donde existe) dice el estado del MCP y apunta a `sdd-kit`.
- **US-2 — Operación tipada.** Un agente abre un fix, reserva ids, cierra una task, corre el gate, valida o verifica
  con tools del MCP, sin armar flags por shell. CA: cada comando del catálogo es una tool con schema y devuelve el
  JSON del script; un argumento inválido falla antes de ejecutar nada.
- **US-3 — Siempre disponible.** El MCP está instalado en la máquina y registrado en los arneses, también fuera del
  repo (Claude Desktop, otra carpeta, Studio sin proyecto). El kit chequea al instalar, al actualizar y al arrancar
  la sesión: si falta, lo instala o lo registra; si no puede, lo dice en una línea y el agente usa `pnpm sdd:*`.
  CA: `pnpm sdd:mcp --status|--install|--repair`; un repo recién clonado queda con el MCP operativo tras `pnpm install`.
- **US-4 — Varios proyectos.** Desde una sesión que no está en el repo, el agente lista los proyectos con kit de la
  máquina y opera sobre uno. CA: tool `sdd_projects` + argumento `project` en cada tool.
- **US-5 — Contexto mínimo.** Cada actor (orquestador, roles, implementores, reviewer, steward, Studio) pide al MCP
  solo el contexto de su unidad (`sdd_context`: paquete por rol y unidad, estado corto) en vez de leer
  constitutions y registros completos. CA: medición antes/después con `sdd:pack --stats` sobre un ciclo real.
- **US-6 — Gate y ataduras coherentes.** Abrir un fix, correr el gate o `sdd_use` por MCP ata la sesión igual que el
  comando de shell (mod de Claude Code y puente de Studio). CA: test del mod con `mcp__sdd__fix_open` y con
  `pnpm sdd:fix` (este último es un bug de 0.25.0).
- **US-7 — Studio sobre el mismo MCP.** Los agentes que corre el puente reciben el MCP `sdd` y la skill; los
  contratos `kit.*` de Studio se validan contra el catálogo. CA: un hilo de Studio abre y cierra un fix por MCP;
  un test de contrato falla si Studio y el catálogo divergen.

## Decisiones de diseño (a confirmar en la apertura)
- **D-01 Catálogo** `sdd/commands.json` (del kit, con schema): por comando, nombre, script, argumentos tipados,
  forma de la salida `--json`, si escribe registros y qué rol lo usa. Los scripts siguen siendo la única
  implementación; el catálogo es su contrato. Un test de contrato lo cruza con cada script (`--help`/`--json`).
- **D-02 Servidor delgado, sin desfase de versión.** `sdd-mcp` (stdio, Node, sin dependencias nuevas) no trae lógica
  del kit: resuelve el proyecto (`project`, raíces MCP o cwd), **lee el catálogo de ese repo** y ejecuta **sus**
  scripts con `execFile` (sin shell). Un mismo servidor instalado en la máquina sirve a repos con kits de versiones
  distintas. Tools: una por comando del catálogo (`sdd_fix_open`, `sdd_reserve`, `sdd_task_done`, …) más
  `sdd_projects`, `sdd_status` y `sdd_context`; resources de solo lectura para specs, ciclos, fixes y reservas.
- **D-03 Instalación en dos niveles.**
  - *Máquina:* `~/.sdd-harness/mcp/` con el servidor fijado por versión y el registro de proyectos
    (`~/.sdd-harness/projects.json`, lo actualiza `setup-agents` en cada repo). Se registra a nivel usuario en cada
    arnés presente (Claude Code, Gemini, Copilot/VS Code, Codex). Es lo que lo hace disponible desde cualquier lugar.
  - *Proyecto:* `.mcp.json`, `.vscode/mcp.json` y `.gemini/settings.json` con `node sdd/scripts/sdd-mcp.mjs` vía
    `mcp-config.mjs` (lo mismo que hoy con tucu-ui y video-maker). Funciona aunque no haya instalación de máquina.
- **D-04 Chequeo y auto-reparación.** `sdd/scripts/sdd-mcp-setup.mjs` (`pnpm sdd:mcp`), idempotente como
  `setup-rtk.mjs`: `--status` (instalado, versión, registrado en qué arneses, responde un `initialize`),
  `--install`, `--repair`. Lo corren `setup-agents` (install y update) y el `postinstall`. El hook de la regla cero
  hace el chequeo rápido (sin red) y agrega una línea de estado; `sdd:validate` avisa en una línea si falta. Si no
  puede instalar ni conectar, nunca bloquea: el fallback `pnpm sdd:*` está siempre.
- **D-05 Descubrimiento en la regla cero.** El bloque `regla-cero` de los arneses suma una línea (dentro del tope
  de tamaño): «Este repo usa el kit SDD: operalo con el MCP `sdd` (o `pnpm sdd:*`); playbooks en la skill
  `sdd-kit`». El hook `SessionStart` agrega el estado real del MCP. Copilot y Gemini sin hook leen la línea fija.
- **D-06 Skill `sdd-kit`.** Playbooks cortos por situación (abrir ciclo, specs en paralelo, fix sobre spec cerrada,
  integrar ramas, cerrar ciclo o fix, status) y por rol, cada paso con la tool MCP y su `pnpm` equivalente. Los
  agentes y el steward reemplazan sus listas de comandos por una línea que apunta a su playbook. Se valida contra
  el catálogo.
- **D-07 Ataduras.** El mod ata desde `sdd:fix` (arreglo de 0.25.0) y desde las tools MCP que imprimen `SDD-BIND`;
  el puente ya ata desde cualquier salida con la marca.
- **D-08 Seguridad.** El servidor solo ejecuta comandos del catálogo con argumentos validados por schema, sin shell,
  sin red y solo sobre carpetas con `sdd/` registradas o pedidas explícitamente. Las tools que escriben lo dicen en
  su descripción (los clientes pueden pedir aprobación). El SPEC GATE sobre el código no cambia.
- **D-09 Interruptor.** `sdd/tools.json → sdd_mcp` (prendido por defecto en instalaciones nuevas); prenderlo o
  apagarlo es del dev (`pnpm sdd:mcp --enable|--disable`), como rtk y el mod.

## Preguntas para el dev
1. **Registro a nivel usuario** (escribe `~/.claude.json`, `~/.gemini/settings.json`, el `mcp.json` de usuario de
   VS Code y `~/.codex/config.toml`): ¿automático en `init`/`update`, o se pregunta una vez y `pnpm sdd:mcp --install`
   lo hace explícito?
2. **Tools que escriben** (abrir/cerrar fix, cerrar task, reservar, formatear): ¿disponibles para todos los agentes,
   o solo para orquestador/reviewer/steward con los demás en solo lectura?

## Ciclos propuestos
- **cycle-01 — Catálogo y servidor** (apps/cli): `commands.json` + schema, `sdd-mcp.mjs` stdio con tools, resources,
  `sdd_projects`/`sdd_status`/`sdd_context`, registro de proyecto, mod con ataduras (incluye el bug de `sdd:fix`),
  tests de contrato y de protocolo MCP.
- **cycle-02 — Instalación y chequeo** (apps/cli): instalación de máquina, registro de proyectos y de arneses a
  nivel usuario, `pnpm sdd:mcp`, `setup-agents`/`postinstall`, hook de la regla cero, aviso de `sdd:validate`,
  `harness init|update` y `harness mcp` en la CLI.
- **cycle-03 — Skill y agentes** (apps/cli): skill `sdd-kit`, agentes/steward/prompts apuntando a sus playbooks,
  línea de la regla cero, medición de contexto antes/después.
- **cycle-04 — Studio** (libs/studio-protocol, apps/studio-bridge, apps/studio): agentes del puente con el MCP y la
  skill, contratos `kit.*` contra el catálogo, estado del MCP en Kit, prueba en el navegador.
