# Spec: Antigravity support (kitchen-crew v0.3.0)

## Goal

Make kitchen-crew installable and usable in Google Antigravity, with the same agents, skills, and safety hooks as on Claude Code, from this one repository. Claude Code users see no behaviour change.

## Context

- **Spike done.** Findings for `agy` 1.5.31 are in `docs/antigravity-notes.md` and override the doc-based notes below where they differ. Decisions taken from it (approved by the user): main-session decisions use `force_ask`; per-agent hooks do not exist, so the section 4 fallback applies; `AGENTS.md` is read natively; `Bash` maps to `run_command` plus `manage_task`, with `manage_task send_input` listed as a known limitation.
- Today the plugin lives in `plugins/kitchen-crew/`: `agents/*.md`, `skills/*/SKILL.md` (with `setup/templates/`), `hooks/hooks.json`, and `hooks/{lib,guard-commands,guard-writes}.mjs`. Tests: `node --test "tests/hooks/*.test.mjs"`.
- Antigravity (per its docs as of December 2026; details marked *verify* must be confirmed in the spike, section 1):
  - Plugin manifest is `plugin.json` at the plugin root (or `.antigravity-plugin/plugin.json`). Fields allowed: `$schema`, `name`, `displayName`, `description`, `version`, `disabled`, `logo`, `suggestedPrompts`, `skills`, `author`, `homepage`, `repository`, `license`, `keywords`, `extensions`. No `hooks`, `agents`, or `commands` key.
  - Components at the plugin root: `skills/<name>/SKILL.md`, `agents/<name>.md`, and `hooks.json` (root level, not `hooks/hooks.json`).
  - `hooks.json` format: `{"<group>": {"PreToolUse": [{"matcher": "<regex>", "hooks": [{"type": "command", "command": "...", "timeout": 10}]}]}}`. Hooks run with `cwd` = plugin root; use relative paths (`node ./hooks/x.mjs`). On Windows the command runs through `cmd.exe`.
  - Tools: one shell tool `run_command` (args `CommandLine`, ...), `write_file` (`Path`, `Content`, ...), `edit_file` (`Path`, `Target`, `Replacement`, ...), `read_file`, `search_web`, `invoke_subagent`, `send_message`.
  - Hook stdin (camelCase): `conversationId`, `rootConversationId`, `workspacePaths`, `cwd`, `hookEventName`, `toolCall: {id, name, args}`. A subagent call has `rootConversationId !== conversationId`. There is no field naming the subagent.
  - Hook stdout: `{"decision": "allow"|"deny"|"ask"|..., "reason": "..."}`, exit 0. Crashes, non-zero exits, and bad JSON are logged and ignored (fail open).
  - Subagent frontmatter: `name`, `description` (required), `tools` (string array, Antigravity tool names), `model` (`inherit`|`flash_lite`|`flash`|`pro`), `subagent`, `mainAgent`, `hooks` (paths of dependent customizations; *verify* whether this gives per-agent hooks).
  - Known bugs: `agy plugin install`/`import claude` copies Claude's `hooks/hooks.json` unconverted and leaves `${CLAUDE_PLUGIN_ROOT}` unexpanded, so the import path cannot be relied on. Forum reports say the IDE (2.1.1) and App (2.5.0) may not fire hooks at all; the `agy` CLI does.
- Both platforms read `agents/*.md` but need different `tools:` values, and a wrong tool name can hang an Antigravity subagent. One shared agents folder is therefore not possible.

## Hard constraints

- **Claude Code side unchanged.** No behaviour change in `plugins/kitchen-crew/`: same decisions, messages, and fail-open rules. All existing tests pass unmodified (helpers may gain options).
- **Single source of truth.** `plugins/kitchen-crew/` is the only folder edited by hand. The Antigravity plugin is generated from it.
- **No dependencies.** The generator and hooks stay plain Node 18+, no npm packages.
- **Fail open, as today.** On either platform, unreadable or unexpected hook input lets the action through with a warning on stderr.
- **Same decision rules.** Guarded commands are denied for subagents and asked in the main session, on both platforms (on Antigravity "asked" means `force_ask`).

## Scope

### 1. Spike (before any code), results in `docs/antigravity-notes.md`

Confirm on the `agy` CLI (record the version), and write down each finding the way `docs/claude-code-notes.md` does:

1. How to install a plugin from a local path and from a GitHub repo subfolder (`plugins/kitchen-crew-antigravity`).
2. That the documented hook stdin and stdout match reality, including `rootConversationId` in a subagent call and `decision: "ask"` prompting in the main session.
3. Which shell `run_command` uses on Windows, macOS, and Linux (decides bash vs PowerShell parsing).
4. Whether the subagent `hooks` frontmatter field gives a subagent its own `PreToolUse` hooks (decides section 4).
5. Whether Antigravity reads `AGENTS.md` at the workspace root as project instructions (decides section 6).
6. How skills are invoked (`/kitchen-crew:cook` vs `/cook`) and whether skill text gets a plugin-root variable.
7. Whether IDE and App fire plugin hooks in the current versions.
8. Whether `agy` can be installed non-interactively in GitHub Actions (decides CI in section 8).

If a finding contradicts this spec, stop and report it to the user before continuing.

### 2. Hook adapter (`plugins/kitchen-crew/hooks/lib.mjs`)

- Add a `--platform <claude|antigravity>` argument to `guard-commands.mjs`; default `claude` (so the existing Claude `hooks.json` needs no change). `guard-writes.mjs` is not wired on Antigravity (section 4) and does not change.
- Normalize input into one internal shape used by the guard logic:
  - Claude: as today (`tool_name`, `tool_input.command`, `agent_id`, `agent_type`, `cwd`, `CLAUDE_PROJECT_DIR`).
  - Antigravity: only `toolCall.name === "run_command"` is checked; any other tool gives no decision. `toolCall.args.CommandLine` → command; subagent = `rootConversationId` is a non-empty string different from `conversationId`. Project root (the analogue of Claude's `CLAUDE_PROJECT_DIR`) = the longest absolute `workspacePaths` entry that contains `cwd`, else `cwd`, else the first absolute `workspacePaths` entry. Entries that are not absolute paths (relative paths, URIs) are ignored. This way the root never excludes `cwd`. Base dir for resolving commands = `cwd`, else the project root.
- Shell dialect on Antigravity: PowerShell when `process.platform === "win32"`, bash otherwise. The env var `KITCHEN_CREW_SHELL=bash|powershell` overrides this only when `KITCHEN_CREW_TEST=1` is also set, so tests are deterministic on every OS and the override cannot weaken the guard in real use.
- Output: Claude as today; Antigravity `{"decision": "deny"|"force_ask", "reason": "..."}` on stdout and nothing else, exit 0. No decision = no output, exit 0. The reason texts are the same as on Claude.
- Missing or empty `rootConversationId` on Antigravity is treated as the main session (`force_ask`, never silently allow a guarded command).

### 3. Generator (`scripts/build-antigravity.mjs`)

Generates `plugins/kitchen-crew-antigravity/` from `plugins/kitchen-crew/`, deleting and recreating it each run so no stale files remain:

- `plugin.json`: native manifest with `name: "kitchen-crew"`, and `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords` copied from `.claude-plugin/plugin.json`. No fields outside the published schema.
- `hooks.json`: native format, one group `kitchen-crew`, one `PreToolUse` entry matching `^run_command$` → `node ./hooks/guard-commands.mjs --platform antigravity`, timeout 10. No write-guard entry (section 4).
- `hooks/*.mjs`: copied byte for byte (no forked logic).
- `agents/*.md`: same body; frontmatter rewritten:
  - `tools` mapped: `Read`/`Grep`/`Glob` → `read_file`, `Bash` → `run_command`, `manage_task`, `Write` → `write_file`, `Edit` → `edit_file`; deduplicated in order of first appearance; YAML flow list (`tools: [a, b]`).
  - `model` mapped: `opus` → `pro`, `sonnet` → `flash`, `haiku` → `flash_lite`, else `inherit`.
  - Add `subagent: true`, `mainAgent: false`. Drop Claude-only keys (`maxTurns`, `memory`, `color`).
  - An unknown Claude tool name makes the generator exit non-zero (never emit an unmapped name).
- `skills/**`: copied, with platform wording rewritten through a small, explicit replacement table kept in the generator (for example the delegation wording in `cook` and `${CLAUDE_PLUGIN_ROOT}` in `upgrade`). Each table entry must match at least once, or the generator fails, so wording drift in the source is caught.
- Adds a header line to generated Markdown/JSON where the format allows it (`<!-- generated by scripts/build-antigravity.mjs; edit plugins/kitchen-crew/ instead -->` in Markdown after frontmatter).
- `--check` flag: regenerate in memory and exit non-zero if the committed folder differs.
- `--src <dir>` and `--out <dir>` options (defaults `plugins/kitchen-crew` and `plugins/kitchen-crew-antigravity`; relative paths resolve against the repo root), so tests can run it on temp fixtures. Errors go to stderr with the offending file and entry.
- Safe delete: the generator only removes an existing `--out` folder that is empty or looks generated (root `plugin.json` with `"name": "kitchen-crew"` and a root `hooks.json`, and no `.git`). Otherwise it exits non-zero without touching it.

### 4. Per-agent write limits on Antigravity

The spike showed per-agent hooks do not fire, and hook input does not name the subagent. So:

- michelin-judge's generated `tools` has no `write_file`/`edit_file` (it loses memory writes on Antigravity). The replacement table changes its memory instructions to say project memory is not available on this platform.
- poison-taster's write limit stays a prompt rule only.
- README states both gaps.

### 5. Skills wording

- `cook`: delegation is phrased so it works on both (Claude: subagent by name via the Agent tool; Antigravity: `invoke_subagent` with the agent's bare name). Prefer platform-neutral wording in the source; use the replacement table only where neutral wording is not possible.
- `$ARGUMENTS` is not substituted on Antigravity: in the generated skills it becomes wording like "the text the user gave after the command".
- `upgrade`: on Antigravity the templates are found relative to the skill (`../setup/templates/`); `${CLAUDE_PLUGIN_ROOT}` stays on Claude.
- Skills and agents read "the project's instructions file": on Claude Code `CLAUDE.md`, or `AGENTS.md` if there is no `CLAUDE.md`; on Antigravity `AGENTS.md`, or `CLAUDE.md` if there is no `AGENTS.md` (Antigravity loads `AGENTS.md`, not `CLAUDE.md`).
- Generated text names no Claude tool (say "the shell", not "Bash"), and only claims hook enforcement for push, merge, deploy, and publish commands.

### 6. Setup on Antigravity

- `setup` on Antigravity writes the template as `AGENTS.md` (read natively, per the spike); on Claude Code it still writes `CLAUDE.md`. Same content, same `<!-- kitchen-crew template: X.Y.Z -->` marker, so `upgrade` works on either file.
- If the repo already has `CLAUDE.md` but no `AGENTS.md`, `setup` on Antigravity asks the user before creating `AGENTS.md` (offering to copy the existing `CLAUDE.md` content) and does not create it without a yes.
- The template content itself does not change in this task.

### 7. README and docs

- README: new "Antigravity" section with install steps (`agy plugin install https://github.com/GeminityLabs/kitchen-crew/tree/main/plugins/kitchen-crew-antigravity`), what works, and the differences: hooks only verified on the `agy` CLI, per-agent write limits (section 4), `manage_task send_input` not guarded, Claude-only features (agent memory, `maxTurns`), and `KITCHEN_CREW_GUARD=off`.
- README: warn not to install `plugins/kitchen-crew` or use `agy plugin import claude` (in 1.5.31 the conversion leaves the hooks without their script and skips the agents); install the generated plugin instead.
- `docs/antigravity-notes.md`: spike findings and the version they were checked on.
- Contributor note (README or notes): edit only `plugins/kitchen-crew/`, then run `node scripts/build-antigravity.mjs`.

### 8. CI and release

- CI: run the generator with `--check`; JSON-parse the generated `plugin.json` and `hooks.json`; run all hook tests; install `agy` with the official script (`AGY_CLI_DISABLE_AUTO_UPDATE=true`) and run `agy plugin validate plugins/kitchen-crew-antigravity --strict` (no login needed, per the spike). Only the install may be non-blocking; when `agy` installed, a validation failure fails CI. `AGY_CLI_DISABLE_AUTO_UPDATE` is set at job level.
- Bump `version` to `0.3.0` in `.claude-plugin/plugin.json` (the generated manifest follows).
- `CHANGELOG.md` 0.3.0 entry with **"Project changes needed: no."**

## Acceptance criteria

1. `claude plugin validate .` and `claude plugin validate plugins/kitchen-crew` pass; all existing hook tests pass unmodified in their assertions.
2. `node scripts/build-antigravity.mjs` produces `plugins/kitchen-crew-antigravity/` with `plugin.json`, root `hooks.json`, `hooks/{lib,guard-commands,guard-writes}.mjs` identical to the source, `agents/` (3 files), and `skills/` (4 skills plus `setup/templates/`). Running it twice yields no diff.
3. `node scripts/build-antigravity.mjs --check` exits 0 on a clean tree and non-zero after any change to a source agent, skill, or hook that was not regenerated.
4. Generated `plugin.json` has only schema-allowed keys, `name: "kitchen-crew"`, and the same `version` as the Claude manifest.
5. Generated agent frontmatter: tools exactly `michelin-judge` → `[read_file, run_command, manage_task]`, `poison-taster` and `master-chef` → `[read_file, run_command, manage_task, write_file, edit_file]`; models `opus` → `pro`, `sonnet` → `flash`; `subagent: true`, `mainAgent: false`; no `maxTurns`/`memory`. Generated `hooks.json` has exactly one `PreToolUse` entry, for `run_command`. A source agent with an unknown tool name makes the generator exit non-zero (tested with a temp fixture).
6. A replacement-table entry that no longer matches its source text makes the generator exit non-zero (tested). No generated skill contains `$ARGUMENTS` or `${CLAUDE_PLUGIN_ROOT}`; no generated skill or agent says "Bash" as a tool name or puts `CLAUDE.md` before `AGENTS.md` in the instructions-file wording; generated setup asks before creating `AGENTS.md` next to an existing `CLAUDE.md`, and its "do not overwrite" rule names `AGENTS.md` explicitly. The generator refuses to delete a non-empty `--out` that does not look generated (tested with a temp folder holding an unrelated file, which must survive), and resolves relative `--src`/`--out` against the repo root (tested by running it from another working directory).
7. New tests feed Antigravity-format input to `guard-commands.mjs --platform antigravity` and assert Antigravity-format output (stdout is exactly one JSON object with only `decision` and `reason`):
   - `run_command` with `git push`, `vercel --prod`, and `pnpm run deploy` (temp `package.json`): `deny` when `rootConversationId !== conversationId`; `force_ask` when equal; `force_ask` when `rootConversationId` is missing or empty.
   - `run_command` with `pnpm test`: no output, exit 0.
   - Other tools (`write_file`, `read_file`, `invoke_subagent`): no output, exit 0.
   - With `KITCHEN_CREW_SHELL=powershell` a PowerShell-only form (such as `Invoke-Expression "git push"`) is caught; with `KITCHEN_CREW_SHELL=bash` a bash-only form (such as `bash -c "git push"`) is caught.
   - Project files: `pnpm run deploy` resolves `package.json` from `cwd`, and from the first absolute `workspacePaths` entry when `cwd` is missing.
   - Subfolder cwd: with `cwd` = `<ws>/apps/web` and `workspacePaths` = `[<ws>]`, an in-project script outside the subfolder (`bash ../../scripts/go.sh`, where `go.sh` contains `git push`) is caught, and a `pnpm -r <name>` script defined in a workspace package listed in the repo-root `pnpm-workspace.yaml` is resolved and caught (same verdicts as the Claude format with `CLAUDE_PROJECT_DIR=<ws>`).
   - `KITCHEN_CREW_SHELL` is ignored unless `KITCHEN_CREW_TEST=1` is set.
   - Root never excludes `cwd`: with `cwd` outside every `workspacePaths` entry, `bash ./go.sh` (in `cwd`, containing `git push`) is caught; a relative or `file://` `workspacePaths` entry is ignored, and the same command is caught.
   - Malformed JSON, empty stdin, missing `toolCall`, `args.CommandLine` not a string: no stdout, exit 0, warning on stderr.
   - `KITCHEN_CREW_GUARD=off`: no decision.
   - Without `--platform`, the Claude behaviour is unchanged (existing tests cover this).
8. A parity test runs a table of at least 30 commands taken from the existing command-guard tests (every guarded category, including the 0.2.3 ones: package scripts with a fixture `package.json`, pre/post scripts, workspace filters, `turbo`, `nx`, `make`, script files, and `gh api` merge/release calls; chains and wrappers; and the safe list) through both input formats, for a subagent and for the main session, and asserts the same verdict (Claude `deny`/`ask`/none ↔ Antigravity `deny`/`force_ask`/none).
9. Manual check on the `agy` CLI, recorded in `docs/antigravity-notes.md` with the version: plugin installs from the local generated folder and `agy plugin validate --strict` passes apart from the missing-logo note; `/kitchen-crew:cook` is listed; a main-session `git push` is denied in `agy -p` (headless `force_ask`); a subagent `git push` is denied; the generated agents can be invoked.
10. README section 7 changes and `docs/antigravity-notes.md` exist; CI runs the `--check` step; `shellcheck` reports no errors; version is `0.3.0` with a CHANGELOG entry saying "Project changes needed: no."

## Out of scope

- Supporting `agy plugin import claude` for this plugin.
- Guaranteeing hooks in the Antigravity IDE or App (documented, not fixed).
- An Antigravity marketplace listing.
- Changing the `CLAUDE.md` template content or its version marker.
- Porting agent memory to Antigravity.
- Guarding `manage_task send_input` and enforcing per-agent write limits on Antigravity (no platform support; documented instead).
- Other agent platforms (Codex, Cursor, Gemini CLI).

## Open questions

None blocking. Still unverified manually (recorded in `docs/antigravity-notes.md`, not blocking): the interactive `force_ask` prompt in the `agy` CLI, and whether the IDE and App fire plugin hooks.

## How to work

- Branch `feature/antigravity-support`. Commit in logical steps only when the user asks. Do not push, tag, or publish.
- Spike first (section 1), report findings, then poison-taster writes tests from the acceptance criteria, then implement, then michelin-judge reviews.
- When done, report: files changed, test and validation results, the `agy` version checked, anything not verified, and any deviation from this spec with the reason.
