# spec-e-burgos-035-sdd-mcp — cycle-04 · planner

| Task | Qué | Historias | SP | Depende |
| ---- | --- | --------- | -- | ------- |
| TASK-001 | Protocolo: `kit.mcp.*`, `KitMcpStatus`, feature `kit-mcp` | US-3, US-7 | 2 | — |
| TASK-002 | Puente: servidor `sdd` en los turnos, prefijo, ataduras y permisos MCP, handlers `kit.mcp.*`, contrato con el catálogo | US-1, US-7 | 5 | TASK-001 |
| TASK-003 | Web: sección MCP en Kit y pregunta única de máquina; i18n | US-3 | 3 | TASK-002 |
| TASK-004 | Verificación real (navegador + turno real corto) y cierre | US-1, US-3, US-7 | 2 | TASK-003 |

Bloques: **B-01** TASK-001..002 (implementor-back) · **B-02** TASK-003 (implementor-front) · **B-03** TASK-004 (orquestador).
