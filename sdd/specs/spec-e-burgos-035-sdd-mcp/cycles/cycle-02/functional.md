# spec-e-burgos-035-sdd-mcp — cycle-02 · functional

## US-3 — Siempre disponible
- CA-3.1 `pnpm sdd:mcp --install` (o `harness mcp install` desde cualquier carpeta) copia el servidor a
  `~/.sdd-harness/mcp/server/`, registra `sdd` a nivel usuario en cada arnés presente en la máquina y guarda la
  decisión `accepted`. Es idempotente.
- CA-3.2 `harness init` y `harness update sdd` con TTY preguntan una sola vez por máquina «¿Instalar el MCP sdd en
  esta máquina…?»; la respuesta (`accepted|declined`) queda en `~/.sdd-harness/config.json` y no se vuelve a preguntar.
  Sin TTY o con `-y` sin decisión previa: solo registro de proyecto, sin preguntar.
- CA-3.3 Con `accepted`, `setup-agents` (install/update/clon) repara solo: copia el servidor si el del kit es más
  nuevo (nunca baja de versión), re-registra en los arneses donde falte y actualiza el registro de proyectos.
- CA-3.4 `pnpm sdd:mcp --status` dice: interruptor, registro de proyecto por archivo, instalación de máquina (versión,
  decisión), registro de usuario por arnés y si el servidor responde `initialize`. `--uninstall` deshace lo de máquina.
- CA-3.5 Nada de esto bloquea: un fallo de copia o de registro deja un aviso de una línea y el fallback `pnpm sdd:*`.

## US-4 — Varios proyectos
- CA-4.4 `~/.sdd-harness/projects.json` lista los proyectos con kit de la máquina (nombre, ruta, versión del kit,
  última vez visto); lo actualiza `setup-agents` con `accepted`; `sdd_projects` lo lee y descarta rutas que ya no
  tienen `sdd/`.

## US-1 — Estado al arrancar la sesión
- CA-1.1 El hook `SessionStart` (regla cero) agrega una línea: `MCP sdd: proyecto ✓|✗ · máquina ✓ vX|✗|rechazado ·
  playbooks: skill sdd-kit`, sin lanzar procesos ni tocar la red (lee archivos). Si falta, sugiere `pnpm sdd:mcp --install`.
- CA-1.2 `sdd:validate` avisa en una línea si el interruptor está prendido y el proyecto no está registrado en algún
  arnés del repo.
