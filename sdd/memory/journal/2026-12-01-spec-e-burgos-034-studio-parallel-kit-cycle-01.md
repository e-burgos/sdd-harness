# Journal — spec-e-burgos-034 cycle-01 (y spec-e-burgos-033)

- Probar en el navegador todo formulario nuevo de Studio antes de cerrar: los tests en verde no vieron campos sin nombre
  accesible, un fix de repo sin autor posible (repo sin `github.user`) ni una fecha corrida un día.
- Formatear las fechas `YYYY-MM-DD` con `timeZone: 'UTC'`: `Date.parse` las toma como medianoche UTC y en GMT-3 se ven el día anterior.
- Las rules del kit tienen tope de 12.000 caracteres (Antigravity, test en `sdd.generator.integration`): lo nuevo va al
  prompt o a la documentación y en la regla queda una línea.
