# Claude Code notes for kitchen-crew maintainers

Findings from building v0.2.0 that are not obvious from the docs. Checked against Claude Code 2.1.346 (December 2026).

## Hooks

- **Subagent vs main session.** A `PreToolUse` hook input has `agent_id` only when a subagent made the call. `agent_type` alone is not enough: a main session started with `--agent` also has it. The hooks treat a non-empty `agent_id` as "subagent".
- **Plugin agent names.** Plugin subagents report `agent_type` with the plugin prefix (`kitchen-crew:poison-taster`). The hooks also accept the bare name.
- **Hooks in agent frontmatter are ignored for plugin agents** (as are `mcpServers` and `permissionMode`), so the guards live in `plugins/kitchen-crew/hooks/hooks.json`.
- **Windows.** Without Git Bash, Claude Code has no Bash tool and runs commands through the PowerShell tool, so the command guard matches `Bash|PowerShell`. File paths arrive with backslashes.
- **Exec form.** The hooks run as `"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/..."]`. That works on every OS (`node.exe` is a real binary) and avoids shell quoting. If `node` is missing, the hook errors without blocking, so the guard is silently off.
- **"ask" in `-p` mode** becomes a deny, because nobody can answer the prompt.

## Agent memory

- `memory: project` adds Read, Write and Edit to the agent's tools, even if `tools:` leaves them out. The write guard limits michelin-judge to its memory folder.
- A plugin agent's project memory lives in `.claude/agent-memory/kitchen-crew-michelin-judge/` (prefix, then `-`, not `:`). This was found by running the agent; the docs show only `<name-of-agent>`.

## Skills

- `${CLAUDE_PLUGIN_ROOT}` is substituted in plugin skill text; `upgrade` uses it to find the setup templates.
- Test a skill without the installed copy: `claude -p "/kitchen-crew:upgrade" --plugin-dir ./plugins/kitchen-crew --settings '{"enabledPlugins":{"kitchen-crew@kitchen-crew":false}}'`.

## Plugins and marketplaces

- Users get an update only when `version` in `plugin.json` changes.
- `claude plugin validate` needs no login; it passes with an empty `CLAUDE_CONFIG_DIR` and no API key.
- `claude plugin marketplace remove` uninstalls the plugins installed from that marketplace, and two marketplaces cannot share a name. Moving the source therefore means remove, add, then reinstall.

## Tests

- `node --test tests/hooks/` fails on Node 22 (a directory is treated as a module). Use `node --test "tests/hooks/*.test.mjs"`.
