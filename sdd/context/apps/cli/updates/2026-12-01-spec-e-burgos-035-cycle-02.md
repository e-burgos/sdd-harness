# apps/cli — spec-e-burgos-035 cycle-02 (sdd-mcp: instalación y chequeo)

## Estado
El MCP `sdd` puede quedar instalado en la máquina: `lib/mcp-machine.mjs` (`~/.sdd-harness/config.json` con la decisión,
`mcp/server/` copiado por versión sin bajar nunca, `projects.json`) y `lib/mcp-user-harness.mjs` (registro de usuario en
Claude Code vía `claude mcp add -s user`, Gemini, VS Code/Insiders y Codex TOML). `sdd-mcp-setup.mjs` suma `--install`,
`--uninstall`, `--repair`, `--decision`, `--status [--machine] [--json]`; `setup-agents` corre `--project --repair`.
El hook de la regla cero agrega `MCP sdd: proyecto · máquina · playbooks` leyendo solo archivos; `sdd:validate` avisa si
falta el registro de proyecto. CLI: `harness mcp install|status|uninstall` y la pregunta única al final de `init` y
`update sdd` (TTY, sin `-y`, decisión nula).

## Advertencias
- Todo acceso al home pasa por `SDD_HARNESS_HOME`/`SDD_USER_HOME`; `vitest.config.ts` los apunta a tmpdir para toda la
  suite: ningún spec puede escribir el home real.
