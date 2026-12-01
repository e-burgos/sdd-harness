# Medición de contexto — spec-e-burgos-035-sdd-mcp cycle-03

Bytes (UTF-8) del kit en `apps/cli/templates/sdd/`. Carga por rol para una unidad = archivo de agente + skill de rol
(antes) y + playbook del rol (después); el paquete de contexto no cambia con este ciclo y no se cuenta.

## Antes (TASK-001)

| Archivo | Agente | Skill de rol | Agente + skill |
| ------- | -----: | -----------: | -------------: |
| orchestrator | 19831 | 8669 | 28500 |
| reviewer | 17105 | 7536 | 24641 |
| steward | 4504 | 16993 | 21497 |
| implementor-front | 6035 | 3426 | 9461 |
| implementor-back | 5487 | 2907 | 8394 |
| architect | 5291 | 2398 | 7689 |
| planner | 3596 | 2966 | 6562 |
| functional | 2843 | 1939 | 4782 |

Totales: agentes 64692 · skills de rol (8) 46834 · prompts 34514 · núcleos 5249 / 5402 / 5355.

## Después (TASK-005)

Bytes por rol para una unidad: agente + skill de rol + playbook de rol (`skills/sdd-kit/roles/<rol>.md`). La última
columna suma además el `SKILL.md` de `sdd-kit` (3530 B), que solo se lee la primera vez que el agente descubre la skill.

| Rol | Agente antes → después | Skill antes → después | Playbook | Total antes | Total después | Delta | Con SKILL.md del kit |
| --- | ---------------------: | --------------------: | -------: | ----------: | ------------: | ----: | -------------------: |
| orchestrator | 19831 → 18827 | 8669 → 8784 | 2093 | 28500 | 29704 | +1204 | 33234 |
| reviewer | 17105 → 16541 | 7536 → 7649 | 1136 | 24641 | 25326 | +685 | 28856 |
| steward | 4504 → 4174 | 16993 → 17327 | 1223 | 21497 | 22724 | +1227 | 26254 |
| implementor-front | 6035 → 5325 | 3426 → 3371 | 1515 | 9461 | 10211 | +750 | 13741 |
| implementor-back | 5487 → 4774 | 2907 → 2739 | 1511 | 8394 | 9024 | +630 | 12554 |
| architect | 5291 → 4913 | 2398 → 2529 | 968 | 7689 | 8410 | +721 | 11940 |
| planner | 3596 → 3336 | 2966 → 3094 | 616 | 6562 | 7046 | +484 | 10576 |
| functional | 2843 → 2739 | 1939 → 2054 | 518 | 4782 | 5311 | +529 | 8841 |

Totales después: agentes 60629 (antes 64692, -4063) · skills de rol (8) 47547 (antes 46834, +713 por los punteros y las líneas nuevas) · prompts 33532 (antes 34514, -982) · núcleos 5431 / 5584 / 5537
(tope 6000) · `sdd-kit`: SKILL.md 3530, playbooks de situación 12239 (8 archivos, 1.3–1.8 KB c/u), playbooks de rol 9580.

Lectura: lo que se ahorró en agentes y prompts es el relleno de las tablas (solo espacios, contenido idéntico) y las
recetas movidas; lo que se sumó en cada rol es su playbook, que trae por primera vez `sdd:reserve`, `sdd:fix`,
`sdd:merge-drivers`, `sdd:format`, `sdd:validate --closing`, `sdd:verify --maxWorkers` y el MCP. El costo neto por unidad
es +0.5 a +1.2 KB por rol; el paquete de contexto (`sdd_context`) no cambia con este ciclo y no está en la tabla.

## Recetas movidas

| Agente o skill | Receta que ahora vive en `sdd-kit` |
| -------------- | ---------------------------------- |
| implementor-back / front (agente y skill) | GATE B, `sdd:use`, `sdd:release`, `sdd:verify quick/full`, `sdd:task done` sin orquestador → `roles/implementor-*.md` |
| orchestrator (agente y skill) | GATE A, `sdd:rebuild-tasks-index`, GATE B, `sdd:branch`, `sdd:pack`, `sdd:task done` y cálculo del consumo → `roles/orchestrator.md`, `playbooks/abrir-ciclo.md` |
| reviewer (agente y skill) | `sdd:validate --closing`, `sdd:verify full --reuse`, `sdd:rebuild-tasks-index`, `sdd:pr` → `roles/reviewer.md`, `playbooks/cerrar-ciclo-o-fix.md`; suma `sdd:reserve prune` y `sdd:fix close` |
| architect (agente y skill) | `sdd:validate`; suma ids desde la reserva de la spec (`sdd_reserve_list`) → `roles/architect.md` |
| planner (agente y skill) | `sdd:rebuild-tasks-index`, `sdd:validate` → `roles/planner.md` |
| steward (agente y skill) | suma al ruteo y al status: MCP (`sdd:mcp`), reservas, merge drivers y formato → `roles/steward.md`, `playbooks/status-y-salud.md` |
| prompts | `start-sdd-cycle` (`sdd:pack`, `sdd:task`), `hotfix-bypass-gate` (atajo `sdd:fix`); punteros en `review-cycle` y `check-spec-before-implement` |
| `sdd-data-schemas` | la fila «Marcar como done» ya no manda a editar `tasks.json` a mano |
