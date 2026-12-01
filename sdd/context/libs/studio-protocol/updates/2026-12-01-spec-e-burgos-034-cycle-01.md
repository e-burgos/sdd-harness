# libs/studio-protocol — spec-e-burgos-034 cycle-01 (studio-parallel-kit)

## Estado
Contrato de las mejoras del kit para specs en paralelo: `kit.fix.open` (con `author?`) / `kit.fix.close` → `KitFixResult`;
`kit.reservations.list|reserve|release|prune` → `KitReservations`; `kit.mergeDrivers.status|install` → `KitMergeDrivers`;
`kit.format.check|apply` → `KitRegistryFormat`; `kit.verify.run` suma `maxWorkers` (1–64); snapshot `verifyMaxWorkers`.
Feature `kit-parallel` en el handshake. Fuente: `src/parallel.ts`.
