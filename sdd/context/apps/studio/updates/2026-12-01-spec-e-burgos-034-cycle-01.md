# apps/studio — spec-e-burgos-034 cycle-01 (studio-parallel-kit)

## Estado
Fixes: «Nuevo fix» (`FixOpenForm`, autor prellenado desde `github.status` o recordado por proyecto) y «Cerrar fix»
(`FixCloseForm`); el fix recién creado queda seleccionado con `pnpm sdd:use <FIX-id>` copiable. Kit › Paralelo
(`KitParallelView`): merge drivers, formato de registros y reservas (ids reales `EP-001–EP-010`). Resumen de la spec con
sus reservas (`SpecReservations`). Verificación con «máx. workers» y su default. Todo oculto sin `kit-parallel`.
`fix-date.ts` formatea las fechas sin hora en UTC (antes corría un día en zonas negativas). i18n en `lib/i18n/modules/parallel.ts`.
