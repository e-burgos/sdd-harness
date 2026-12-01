# SPEC-e-burgos-034: Studio usa las mejoras del kit para specs en paralelo

> Estado: **in-progress**. Depende de spec-e-burgos-033 (kit 0.25.0) y de FIX-e-burgos-020/021/022 (0.25.1).

## Resumen ejecutivo
El kit ganó `sdd:fix`, `sdd:reserve`, merge drivers de registros, `sdd:format` y el tope de workers de
`sdd:verify`. Studio todavía obliga a salir a la terminal para todo eso. Esta spec lo lleva al puente y
a la web, con los mismos scripts del kit por debajo (`--json`), sin reimplementar reglas.

## Historias de usuario
- US-1 — Fixes desde Studio. En el módulo Fixes abro un fix (spec o repo, título, tipo, severidad,
  descripción) y cierro uno abierto (archivos, consumo, modelo, esfuerzo, rol). CA: el fix aparece en la
  lista con su estado; los errores del script se muestran tal cual.
- US-2 — Reservas de ids. En Kit veo las reservas (spec, app, rangos `EP-`/`COMP-`, prefijo de migración),
  reservo para una spec, libero una y limpio las de specs cerradas; en la spec veo sus reservas. CA: lo
  que se ve es lo que devuelve `sdd:reserve list --json`.
- US-3 — Salud del merge. En Kit veo si los merge drivers están registrados y si los registros están en
  formato canónico, y los registro / formateo con un botón. CA: el estado se refresca después de actuar.
- US-4 — Verify acotado. El panel de verify muestra el tope de workers efectivo y deja elegir otro para
  la corrida. CA: `kit.verify.run` pasa `--maxWorkers`.

## Restricciones
- El puente corre los scripts del kit (`sdd-fix`, `sdd-reserve`, `sdd-merge`, `sdd-format`) sin shell y con
  argumentos validados por el protocolo; nada de lógica duplicada.
- Feature `kit-parallel` en el handshake: una web nueva con un puente viejo oculta lo que no existe.
- i18n es/en; tucu-ui sin wrappers; escala tipográfica de Studio.

## Criterios de aceptación
- CA-001: abrir y cerrar un fix desde Studio deja `sdd:validate` en verde en el workspace.
- CA-002: reservar desde Studio devuelve rangos que `sdd:reserve list` confirma.
- CA-003: registrar drivers y formatear desde Studio cambian el estado mostrado.
- CA-004: una corrida de verify desde Studio con tope N muestra `max workers: N`.
- CA-005: verificación real en el navegador contra un workspace de `examples/`.

## Ciclos propuestos
- cycle-01 — US-1..US-4 (flow lite; libs/studio-protocol, apps/studio-bridge, apps/studio).
