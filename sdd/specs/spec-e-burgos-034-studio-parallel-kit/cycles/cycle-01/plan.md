# spec-e-burgos-034-studio-parallel-kit — cycle-01 · plan (lite)

> Módulo: studio-parallel-kit | Subproyectos: libs/studio-protocol, apps/studio-bridge, apps/studio | 2026-12-01 · Rama `feat/studio-parallel-kit` (sobre `fix/kit-validate-noise-format-workers`).
> Objetivo: Studio opera `sdd:fix`, `sdd:reserve`, los merge drivers, `sdd:format` y el tope de `sdd:verify` sin terminal. Fuera de alcance: resolver conflictos de merge desde Studio, editar `reservations.json` a mano, `usage` real (issue #95).

## Historias
- US-1 — Fixes desde Studio. CA: abrir (spec|repo, título, tipo, severidad, descripción) y cerrar (archivos, tokens, modelo, esfuerzo, rol, approx, test) un fix; errores del script visibles.
- US-2 — Reservas. CA: Kit › Paralelo lista, reserva, libera y limpia; la spec muestra sus reservas.
- US-3 — Salud del merge. CA: estado de drivers y de formato, con «Registrar» y «Formatear»; se refresca al actuar.
- US-4 — Verify acotado. CA: el panel muestra el tope efectivo y deja elegir otro; `kit.verify.run` pasa `--maxWorkers`.

## Tasks (detalle en tasks.json)
- TASK-001 — Protocolo: comandos y resultados zod (D-01), feature `kit-parallel`, specs.
- TASK-002 — Puente: un runner de scripts `--json` (D-02) y un handler por comando; refresco del watcher; specs con scripts reales sobre un workspace temporal.
- TASK-003 — Studio: Fixes (abrir/cerrar), Kit › Paralelo, reservas en la spec, tope en verify; i18n es/en; specs.
- TASK-004 — Verificación real en el navegador (puente + web locales contra un workspace de `examples/`) y cierre.

## Decisiones técnicas
- D-01 Comandos nuevos (todos con resultado sincrónico, no `runId`):
  - `kit.fix.open { spec: string|null, title (1–120), type: HOTFIX|BUGFIX|FIX|IMPROVEMENT, severity: critical|high|medium|low, description? (≤2000) }` y `kit.fix.close { fix: /^FIX-[a-z0-9-]+-\d{3}$/, files: string[1..200] (rutas relativas sin `..`), tokens? | tokensIn+tokensOut, model, effort, agent, source?, approx?, test? (≤500) }` → `KitFixResult { ok, fix?: FixId, document?, marker?, error? }`.
  - `kit.reservations.list` → `KitReservations { policy, reservations: { spec, app, created_at, ep?: {from,to}, comp?: {from,to}, migration? }[] }`; `kit.reservations.reserve { spec, app?, ep? (1–500), comp? (1–500), migration? }`, `kit.reservations.release { spec, app? }`, `kit.reservations.prune` → `KitReservations` actualizado o `{ error }`.
  - `kit.mergeDrivers.status` / `kit.mergeDrivers.install` → `KitMergeDrivers { drivers: { json, constitution, generated: boolean }, attributes: boolean }`.
  - `kit.format.check` / `kit.format.apply` → `KitRegistryFormat { files: string[] }` (fuera de formato o reescritos).
  - `kit.verify.run` suma `maxWorkers?: 1–64`; el snapshot o `kit.index` expone el tope por defecto (`verify.max_workers` de `global.json`, o null).
  - Feature `kit-parallel` en el handshake del puente; la web la consulta con `useBridgeFeatures`.
- D-02 El puente corre `node sdd/scripts/<script>.mjs … --json` con `execFile` (sin shell, `cwd` = raíz, timeout 60 s), parsea el JSON de stdout; exit 2 ⇒ `bad-request` con el mensaje del script; JSON ilegible ⇒ error interno. Después de escribir (`open`, `close`, `reserve`, `release`, `prune`, `apply`, `install`) refresca el watcher. Las formas de salida son las de `sdd-fix.mjs`, `sdd-reserve.mjs`, `sdd-merge.mjs status --json` y `sdd-format.mjs --json`: el puente las mapea a los tipos del protocolo, no las reinventa.
- D-03 Web: Fixes suma «Nuevo fix» (formulario) y «Cerrar» en la tarjeta de un fix `pending|in-progress`; Kit suma la vista «Paralelo» (drivers + formato + reservas con formulario); la pestaña de la spec muestra sus reservas como chips; el panel de verify muestra «máx. workers» con el default y un campo opcional. Todo oculto sin `kit-parallel`.
