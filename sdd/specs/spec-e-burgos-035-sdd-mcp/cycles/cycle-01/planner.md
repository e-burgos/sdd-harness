# spec-e-burgos-035-sdd-mcp — cycle-01 · planner

> Bloques secuenciales, un implementador continuado (sonnet/high). Todo en `apps/cli` (kit + CLI).

| Task | Qué | Historias | SP | Depende |
| ---- | --- | --------- | -- | ------- |
| TASK-001 | Catálogo `commands.json` + schema + test de contrato contra `--help` y `package.json` (A-01, A-05) | US-2 | 3 | — |
| TASK-002 | `lib/mcp-server.mjs` (JSON-RPC stdio, schema derivado, validador, argv, ejecución) + `sdd-mcp.mjs` (A-02) | US-2 | 5 | TASK-001 |
| TASK-003 | Proyectos y contexto: `lib/mcp-projects.mjs`, `sdd_projects`, `sdd_status`, `sdd_context`, resources (A-02) | US-4, US-5 | 3 | TASK-002 |
| TASK-004 | Registro de proyecto: `sdd-mcp-setup.mjs --project|--status`, interruptor `sdd_mcp`, `setup-agents`, script `sdd:mcp` (A-03) | US-2 | 2 | TASK-002 |
| TASK-005 | Mod: ataduras desde `sdd:fix` y `mcp__sdd__*` (A-04) | US-6 | 1 | — |
| TASK-006 | Integración MCP real por stdio, validador y catálogo del kit, docs y cierre | US-2, US-4, US-5, US-6 | 2 | TASK-003, TASK-004, TASK-005 |

Bloques: **B-01** TASK-001..002 (catálogo y núcleo del servidor) · **B-02** TASK-003..005 (proyectos, registro,
mod) · **B-03** TASK-006 (integración y cierre, con el reviewer).

Riesgos: deriva entre catálogo y scripts (mitigado por el test de contrato); framing stdio (solo stdout para el
protocolo, logs a stderr); clientes que piden otra `protocolVersion` (negociación de A-02).
