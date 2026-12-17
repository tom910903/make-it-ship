---
name: help
description: Quick help (ponytail-help, ponytail-gain, omc info, omc capabilities): lists mis commands, skills, agents, keywords, style levels, MCP tools, hooks; mis info, capabilities, gain. Use for "help", "gain", "capabilities".
---

Here `mis` = the shell function `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }` (define it in the same Bash call). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time.

- Help: run `mis help` (or `mis help <topic>` with topic commands, skills, agents, keywords, styles, mcp or hooks) and show the output as-is. It is generated from the live registries, so never add commands, skills or keywords from memory.
- Versions and counts: `mis info` (plugin version, Node, commit, agents, MCP tool count, hook events).
- Drift: `mis capabilities` compares the commands, skills, agents, MCP tools and hook events with `.make-it-ship/capabilities.lock.json`. `mis capabilities --check` exits 1 on drift; `--write` records the current set (the only file these commands write, inside the repository).
- Gain: `mis gain` shows measured local evidence only: run verdict counts, check pass rates, `mis bench` deltas and shortcut debt. Quote it as-is. If it says `BLOCKED: no benchmark results`, say that the comparison with the original plugins has not been measured yet; never estimate savings.
