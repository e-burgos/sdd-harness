# SPEC-e-burgos-033: Sesiones en paralelo sin fricción — merge de registros, reserva de ids y sdd:fix

> Estado: **in-progress**. Pedido del dev tras la noche del 2026-11-30 en un proyecto real: siete
> specs implementadas en paralelo en worktrees separados e integradas en una rama.

## Resumen ejecutivo
Cada merge chocó en los registros del kit (`api.json`, `components.json`, `schema.json`,
`fixes.json`, `global.json`, `specs/index.json`, `constitution.md`, `tasks.json`) y hubo que
resolverlos a mano con un script que une JSON por id. Los rangos de ids `EP-`/`COMP-` y los
prefijos de migración se repartieron a mano entre sesiones, y cada arreglo chico sobre una spec
cerrada exigió escribir a mano la entrada de `fixes.json` (con todos los campos del schema) y su
documento para pasar el SPEC GATE.

## Historias de usuario
- US-1 — Merge sin conflictos falsos. Un merge driver de git une los registros por id en 3 vías:
  altas de ambos lados, cambios de un solo lado, `changelog` unidos; deja conflicto (marcadores y
  salida ≠ 0) solo si el mismo campo cambió distinto en ambos lados. Escribe el JSON en el formato
  canónico de los scripts del kit. `constitution.md` se une fila por fila (primera columna) y las
  entradas ` · ` de la columna de rol se unen sin duplicar. `tasks.json` y `catalog.json` son
  regenerables: nunca quedan en conflicto, el driver avisa que se regeneren.
- US-2 — Drivers activos sin pasos manuales. El kit trae las líneas en `sdd/.gitattributes`;
  `pnpm sdd:merge-drivers` (y `setup-agents`, que corre en cada install/update) los registra en
  `.git/config`. Sin registrar, git cae al merge de texto de siempre.
- US-3 — Reserva de ids. `pnpm sdd:reserve <spec> --ep N --comp N --migration` reserva rangos
  libres (contemplando huecos, ids de 3 o 4 dígitos y las reservas de todos los worktrees del repo)
  y un prefijo de migración posterior a la última migración y a los ya reservados, en
  `sdd/reservations.json` (schema propio). `sdd:validate` avisa —o falla, según `policy`— si una
  spec usa ids fuera de su reserva o en la de otra. Las reservas se liberan al cerrar la spec.
- US-4 — `sdd:fix`. `pnpm sdd:fix <spec|-> "título" --type … --severity …` asigna el próximo id,
  crea la entrada `in-progress` completa en `fixes.json`, el `.md` desde la plantilla mínima e
  imprime la marca `SDD-BIND`; `pnpm sdd:fix close <FIX-id> --usage …` lo pasa a `implemented`
  con `resolved_at` y `usage`. El SPEC GATE acepta código mientras el fix esté abierto.

## Restricciones
- Todo vive en el kit (`apps/cli/templates/sdd/`): scripts Node sin dependencias nuevas.
- `update sdd` no toca datos: `reservations.json` es dato del usuario.
- Ningún registro existente cambia de forma; `reservations.json` es opcional.

## Criterios de aceptación
- CA-001: un merge real de git con altas en ambos lados de `api.json` termina limpio.
- CA-002: el mismo campo cambiado distinto en ambos lados deja marcadores y el merge en conflicto.
- CA-003: `sdd:reserve` nunca entrega un id usado ni reservado; `sdd:validate` detecta el uso cruzado.
- CA-004: `sdd:fix` + `sdd:fix close` dejan `sdd:validate` en verde y el gate de edición en allow.

## Ciclos propuestos
- cycle-01 — US-1..US-4 (flow lite, solo apps/cli).
