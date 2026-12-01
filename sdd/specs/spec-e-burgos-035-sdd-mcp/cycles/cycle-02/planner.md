# spec-e-burgos-035-sdd-mcp — cycle-02 · planner

| Task | Qué | Historias | SP | Depende |
| ---- | --- | --------- | -- | ------- |
| TASK-001 | `lib/mcp-machine.mjs`: rutas de máquina (`SDD_HARNESS_HOME` para tests), config de decisión, copia versionada del servidor, registro de proyectos | US-3, US-4 | 3 | — |
| TASK-002 | `lib/mcp-user-harness.mjs`: registro a nivel usuario por arnés (Claude Code vía `claude mcp add -s user`, Gemini, VS Code, Codex TOML) con detección de presencia | US-3 | 3 | TASK-001 |
| TASK-003 | `sdd-mcp-setup.mjs`: `--install`, `--uninstall`, `--repair`, `--status` ampliado, `--decision`; `setup-agents` corre `--project --repair --quiet` | US-3 | 2 | TASK-002 |
| TASK-004 | Hook de la regla cero (línea de estado) y aviso de `sdd:validate` | US-1 | 1 | TASK-001 |
| TASK-005 | CLI: `harness mcp install|status|uninstall` y la pregunta única en `init`/`update sdd` | US-3 | 2 | TASK-003 |
| TASK-006 | Integración con HOME temporal, docs y cierre | US-1, US-3, US-4 | 1 | TASK-004, TASK-005 |

Bloques: **B-01** TASK-001..003 · **B-02** TASK-004..005 · **B-03** TASK-006.
Riesgo principal: escribir en configs reales del dev. Mitigación: todo pasa por `SDD_HARNESS_HOME`/`HOME` inyectables;
los tests nunca usan el HOME real.
