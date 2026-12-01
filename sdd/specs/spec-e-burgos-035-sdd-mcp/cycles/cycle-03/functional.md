# spec-e-burgos-035-sdd-mcp — cycle-03 · functional

## US-1 — Descubrimiento
- CA-1.3 El bloque `regla-cero` de `dual-harness/{AGENTS,CLAUDE,GEMINI}.md` suma una línea: el repo usa el kit SDD;
  operarlo con el MCP `sdd` (`sdd_status` primero) o `pnpm sdd:*`; playbooks en la skill `sdd-kit`. Los núcleos siguen
  bajo el tope de 6.000 bytes.
- CA-1.4 La skill `sdd-kit` se descubre sola en Claude Code, Copilot, Gemini/Antigravity y Codex (la expone
  `setup-agents` como al resto) y su `description` la dispara ante cualquier pedido sobre specs, ciclos, fixes,
  registros o el kit.

## US-5 — Contexto mínimo
- CA-5.4 Playbooks de situación: arrancar la sesión, abrir un ciclo, trabajar specs en paralelo, fix sobre una spec
  cerrada, cerrar una task, integrar ramas, cerrar ciclo o fix, status y salud. Cada paso: tool MCP, `pnpm`
  equivalente y qué devuelve. Máximo ~1 pantalla por playbook.
- CA-5.5 Playbooks por rol (orquestador, funcional, planner, arquitecto, implementores, reviewer, steward): qué pide al
  MCP para su contexto (`sdd_context`, `sdd_status`, resources) en vez de leer constitutions y registros completos.
- CA-5.6 Los agentes y las skills de rol reemplazan sus instrucciones operativas de comandos por una línea que apunta
  a su playbook; conservan sus reglas de rol. Ningún comando nuevo (`sdd:reserve`, `sdd:fix`, `sdd:merge-drivers`,
  `sdd:format`, `--closing`, `--maxWorkers`) queda sin cubrir en algún playbook.
- CA-5.7 Medición: bytes de `agents/*.agent.md` + skills de rol antes y después, y bytes que carga cada rol para una
  unidad (paquete + playbook) contra lo que cargaba antes; resultado en `artifacts/context-measure.md` del ciclo.

## Consistencia
- CA-C.1 Un test falla si la skill nombra una tool o un `pnpm sdd:*` que no está en el catálogo, o si un comando del
  catálogo no aparece en ningún playbook.
