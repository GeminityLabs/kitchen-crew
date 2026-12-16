# Antigravity notes for kitchen-crew maintainers

Findings from the Antigravity support spike (`docs/specs/antigravity-support.md`, section 1). Checked against the Antigravity CLI (`agy`) **1.5.31** on Windows 11, December 2026, with a throwaway probe plugin. Items marked *unverified* still need a manual check.

## Plugins

- **Native manifest required.** `agy plugin validate` and the loader want `plugin.json` at the plugin root (or in `.antigravity-plugin/` or `.gemini-plugin/`). A folder with only `.claude-plugin/plugin.json` fails validation.
- **Install from a local folder:** `agy plugin install <dir>` copies the folder to `~/.gemini/config/plugins/<dir-name>/`. Later edits to the source are not picked up; reinstall.
- **Install from GitHub works for a subfolder:** `agy plugin install https://github.com/<owner>/<repo>/tree/<branch>/<path>` clones and installs. So users can install `plugins/kitchen-crew-antigravity` straight from this repo.
- **Do not point it at `plugins/kitchen-crew`.** On a Claude Code plugin, `agy plugin install` auto-converts, and in 1.5.31 the result is broken:
  - Hooks are converted to the native format but Claude's `args` are dropped, leaving `"command": "node"` with no script. The guards are silently off.
  - All three agents are skipped: `tools: Read, Grep, ...` is a string, and Antigravity expects a YAML list.
- **Editing an installed copy in place breaks slash commands.** After changing a `SKILL.md` under `~/.gemini/config/plugins/`, `/skill` calls failed with `NOT_FOUND (code 404)` until the plugin was uninstalled and reinstalled.
- `agy plugin validate <dir|github-url>` needs no login: it passed with an empty home folder. Official installer: `curl -fsSL https://antigravity.google/cli/install.sh | bash` (*unverified* on a CI runner).

## Hooks

- Root-level `hooks.json` in the native format loads from a plugin. The hook process's working directory is the plugin folder. `PLUGIN_ROOT` and `PLUGIN_DATA` are set in the environment; nothing is substituted into `command`. On Windows hooks run through `cmd.exe`, so `node ./hooks/x.mjs` works.
- **Input** matches the docs (camelCase): `conversationId`, `rootConversationId`, `cwd`, `workspacePaths`, `hookEventName`, `stepIdx`, `transcriptPath`, `artifactDirectoryPath`, `modelName`, `lastUserInput`, and `toolCall: {id, name, args}`.
- **`cwd` and `workspacePaths` are plain absolute OS paths** with the same casing, not URIs. Sample from a main-session call on Windows: `"cwd": "C:\\Users\\<user>\\...\\ws"`, `"workspacePaths": ["C:\\Users\\<user>\\...\\ws"]`. In a subagent both were the same as in the main session. `run_command` args seen so far have no `Cwd` field.
- **Subagent detection works:** in the main session `rootConversationId === conversationId`; in a subagent they differ. No field names the subagent, and its transcript does not either.
- **Tool names and arguments seen:**
  - Shell: `run_command`, with `CommandLine`, `WaitMsBeforeAsync`, `toolSummary`.
  - Create or overwrite a file: `write_file`, with `Path` (absolute), `Content`, `Overwrite`.
  - Edit a file: `edit_file`, with `Path`, `Target`, `Replacement`.
  - Also hooked: `invoke_subagent` (`TypeName`, `Role`, `Prompt`), `send_message`, `read_file`, `update_steps`.
  - Antigravity's own Claude converter also matches the legacy names `write_to_file` and `replace_file_content`, so include them in the write matcher.
- **Shell on Windows is Windows PowerShell 5.1** (`$PSVersionTable.PSEdition` = `Desktop`), so on `win32` the command guard must parse as PowerShell. macOS and Linux shells are *unverified* (assume `sh`/`bash`).
- **Decisions:**
  - `deny` blocks the call. The subagent sees `tool call denied by pre-tool hook: <reason>`.
  - Printing nothing, or `{}`, leaves Antigravity's own permission flow in charge and logs no error.
  - **Plain `ask` is weak.** In print mode (`agy -p`) a command with `ask` ran without any prompt. The docs say `ask` respects "Always Allow" grants. `force_ask` in print mode was auto-denied ("headless mode cannot prompt"), which matches what `ask` does in Claude Code `-p`. For push/deploy, use `force_ask`. The interactive prompt itself is *unverified*.
- **Per-agent hooks do not work.** A subagent's `hooks:` frontmatter (`[./agent-hooks.json]` or a folder holding `hooks.json`, paths relative to the agent file) passed validation but never fired. Only plugin-wide hooks run, for both the main session and subagents.
- **Hooks in the IDE and the 2.0 App:** *unverified*. Forum reports say they don't fire.

## Agents

- `agents/<name>.md` with `tools` as a YAML list loads. A string list (Claude style) makes the loader skip the agent.
- Antigravity's own migration skill maps `Bash` to `run_command` **and** `manage_task` (needed to check on background commands). `manage_task` can also `send_input` to a running shell, which the command guard does not see. Treat that like `ssh`: a known limitation.
- An omitted `tools` gives a small read-only default set.

## Skills

- Both `/plugin:skill` and `/skill` invoke a plugin skill.
- **No substitution in skill text:** `${PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_ROOT}` and `$ARGUMENTS` stay literal. The text typed after the command reaches the model as plain text.
- Claude-only skill frontmatter (`disable-model-invocation`, `argument-hint`) passes `agy plugin validate`. Whether agy honours `disable-model-invocation` (so the model never starts `setup` or `cook` on its own) is *unverified*.
- **Paths relative to the skill work:** the agent knows the absolute path of the `SKILL.md` it loaded and can read `templates/...` next to it, or `../setup/templates/...`.

## Manual check of the generated plugin (0.3.0, agy 1.5.31, Windows)

- `agy plugin install plugins/kitchen-crew-antigravity`: 4 skills, 3 agents, 1 hook installed; `agy plugin validate --strict` passes (missing-logo note only).
- Main session, `agy -p`, `git push origin main`: auto-denied (headless `force_ask`). With `KITCHEN_CREW_GUARD=off` the same command ran, so the deny came from the guard.
- Subagent `git push origin main`: denied with `kitchen-crew: subagent may not run \`git push\`...`. master-chef itself refuses before trying (its prompt forbids pushing), so a test subagent was used to reach the hook.
- master-chef and michelin-judge can be invoked; `/kitchen-crew:cook` with no spec path asks which spec to use.
- Not checked: the interactive `force_ask` prompt, and hooks in the IDE or App.

## Project instructions

- `AGENTS.md` (and `GEMINI.md`) at the workspace root is read automatically, walking up to the repo root. `CLAUDE.md` is not read.
