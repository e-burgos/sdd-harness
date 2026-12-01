# spec-e-burgos-035-sdd-mcp — cycle-04 · functional

## US-7 — Studio sobre el mismo MCP
- CA-7.1 Cada turno de un agente del puente recibe el servidor MCP `sdd` (el del repo abierto) además de los que ya
  configura Studio (chrome-devtools), sin pisarlos, si `tools.json → sdd_mcp` está prendido y el script existe.
- CA-7.2 El prefijo estable de los agentes suma una línea: kit SDD instalado, operarlo con las tools `sdd_*` (empezar
  por `sdd_status`/`sdd_context`), playbooks en la skill `sdd-kit`.
- CA-7.3 Un hilo que llama `mcp__sdd__sdd_use`, `sdd_gate` o `sdd_fix_open` queda atado a esa unidad igual que con Bash.
- CA-7.4 Permisos: las tools `sdd_*` de solo lectura (catálogo `writes: false` y `sdd_projects`/`sdd_status`/
  `sdd_context`) se permiten sin preguntar; las que escriben siguen la misma política que el hilo aplica a un comando
  Bash que escribe (modo de permisos, reglas «siempre»).
- CA-7.5 Un test de contrato del puente falla si un comando `kit.fix|reservations|mergeDrivers|format` arma flags que
  el catálogo (`apps/cli/templates/sdd/commands.json`) no declara para ese script.

## US-3 / US-1 — Estado e instalación desde Studio
- CA-3.6 Kit › MCP (vista nueva o sección de Paralelo): interruptor, registro de proyecto por arnés, máquina (decisión,
  versión), registro de usuario por arnés y si responde; botones «Registrar en el proyecto», «Reparar».
- CA-3.7 Si la decisión de máquina es nula, Studio muestra una sola vez la pregunta «¿Instalar el MCP sdd en esta
  máquina…?» (Instalar / Ahora no); la respuesta se guarda con `sdd-mcp-setup --decision` y no se vuelve a mostrar.
- CA-3.8 Todo oculto si el puente no anuncia la feature `kit-mcp`.
