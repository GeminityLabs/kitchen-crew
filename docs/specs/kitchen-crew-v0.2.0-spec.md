# Spec: kitchen-crew v0.2.0

## Goal

Make kitchen-crew safer and easier to run, without breaking projects that already use v0.1.0:

1. Enforce the safety rails with hooks instead of relying on prompts alone.
2. Add slash commands that run the workflow consistently.
3. Tune each agent (model, turn limits, memory).
4. Give users a safe upgrade path and a proper release process.

## Context

- This repo is a Claude Code plugin marketplace. The plugin lives in `plugins/kitchen-crew/`.
- v0.1.0 is installed via `/plugin install` and is in use on at least one real project. That project has its own copy of `CLAUDE.md` and `scripts/set-stage.sh`, created by `/kitchen-crew:setup`.
- Plugin subagents ignore the `hooks`, `mcpServers`, and `permissionMode` frontmatter fields, so hooks must be defined at the plugin level, not in agent files.
- Before implementing hooks or new frontmatter fields, check the current Claude Code docs (https://code.claude.com/docs) for the exact hook input format, how to block or ask, the plugin hooks file location, and the `${CLAUDE_PLUGIN_ROOT}` variable. Do not rely on memory for these details.
- All `.md` files in this repo are written in English.

## Hard constraint: backward compatibility

A project set up with v0.1.0 must keep working after `claude plugin update kitchen-crew`, with no changes to its `CLAUDE.md` or `scripts/`. New features may use new `CLAUDE.md` content when it is present, but must fall back gracefully when it is not.

## Scope

### 1. Safety hooks

Add a plugin-level `PreToolUse` hook on the Bash tool that inspects the command before it runs.

**Commands to guard** (match anywhere in a command chain, including after `&&`, `;`, `|`, and inside `bash -c "..."`):

- `git push`, `gh pr merge`, `gh release create`
- `vercel deploy`, `vercel --prod`, `vercel promote`
- `railway up`, `railway deploy`, `railway redeploy`
- `supabase db push`, `supabase db reset --linked`, `supabase functions deploy`, `supabase secrets set`
- `eas build`, `eas submit`, `eas update`
- `npm publish`, `pnpm publish`, `yarn publish`

**Behavior:**

- If the command comes from a subagent (the hook input identifies the agent), **deny** it with a short reason that tells the agent to report back to the main session instead.
- If the command comes from the main session, **ask** the user to confirm instead of denying, because `CLAUDE.md` allows these actions when the user explicitly requests them.
- Everything else passes through untouched. The hook must never block ordinary commands such as `git status`, `git diff`, `git commit`, `pnpm test`, or `supabase start`.
- Escape hatch: if the environment variable `KITCHEN_CREW_GUARD=off` is set, the hook allows everything.

**Test-file guard for poison-taster:** add a `PreToolUse` hook on `Write` and `Edit`. When the calling agent is `poison-taster`, deny writes to any path that is not a test file, fixture, mock, or test config. Test paths include: `*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `test/`, `e2e/`, `__mocks__/`, `fixtures/`, `vitest.config.*`, `playwright.config.*`, `.detoxrc.*`, `e2e/jest.config.*`. Verify the exact agent identifier a plugin subagent reports to hooks (it may carry the `kitchen-crew:` prefix) and match both forms.

**Implementation notes:**

- Write the hooks as small, dependency-free scripts (bash, or Node if JSON parsing in bash gets fragile). They must run on macOS and Linux.
- Fail open on hook errors (malformed input, missing tools): allow the action and print a warning to stderr, so a broken hook never blocks real work. The only exception is a clear match on a guarded command, which must still be blocked or asked.

### 2. Slash commands (skills)

Add three skills under `plugins/kitchen-crew/skills/`:

- **`spec`** (`/kitchen-crew:spec <short description>`): asks the user a few focused questions (at most 5), then writes `docs/specs/<kebab-name>.md` with: Goal, Scope, Acceptance criteria (numbered, testable), Out of scope, Open questions. Never starts coding.
- **`cook`** (`/kitchen-crew:cook <path-to-spec>`): runs the full workflow for one spec: tests by poison-taster, implementation by master-chef, verification, review by michelin-judge (max 3 rounds), then a summary for the user. The workflow steps live in this skill, so it works with a v0.1.0 `CLAUDE.md`. It reads `CLAUDE.md` for project commands and board settings; if board settings are missing or `gh` fails, it skips tracking and says so once. Never commits, pushes, or merges.
- **`upgrade`** (`/kitchen-crew:upgrade`): compares the project's `CLAUDE.md` and `scripts/set-stage.sh` with the current templates, lists what is missing or outdated, and applies changes only after the user approves each one. It must preserve the user's own edits and filled-in values.

Set `disable-model-invocation: true` on `cook` and `upgrade` so they only run when the user calls them.

Add a version marker comment at the top of the `CLAUDE.md` template, such as `<!-- kitchen-crew template: 0.2.0 -->`, so `upgrade` can tell which version a project was set up with. Treat a missing marker as 0.1.0.

### 3. Agent tuning

Update the frontmatter of the three agents:

| Agent | model | maxTurns | Other |
| --- | --- | --- | --- |
| michelin-judge | opus | 30 | `memory: project`, so it learns recurring issues in each project |
| master-chef | sonnet | 80 | |
| poison-taster | sonnet | 50 | |

Confirm each field name and value against the current subagent docs. Add one line to michelin-judge's prompt telling it to record recurring issues in its memory and check them on every review.

### 4. Release process

- Bump `version` in `plugins/kitchen-crew/.claude-plugin/plugin.json` to `0.2.0`. Users do not receive updates unless this string changes.
- Add `CHANGELOG.md` at the repo root. Every release entry has a line **"Project changes needed: yes/no"**, with what to do when yes. Backfill a 0.1.0 entry.
- Add a GitHub Actions workflow that runs on push and pull request: validates the marketplace and plugin manifests, runs `shellcheck` on all shell scripts, and runs the hook tests. If `claude plugin validate` cannot run in CI without authentication, validate the JSON files with a simpler check instead and note it in the workflow file.
- Update `README.md`: the new commands, the hook behavior and `KITCHEN_CREW_GUARD=off`, and an "Updating" section (`claude plugin update kitchen-crew`, then `/kitchen-crew:upgrade` if the changelog says project changes are needed).

## Acceptance criteria

1. `claude plugin validate .` and `claude plugin validate plugins/kitchen-crew` pass with no errors.
2. Hook tests exist (for example `tests/hooks/`) and feed sample hook-input JSON to the scripts. They cover, at minimum:
   - each guarded command from a subagent is denied;
   - the same command from the main session asks;
   - guarded commands hidden in a chain (`pnpm test && git push`) or in `bash -c` are caught;
   - safe commands (`git status`, `git commit -m "push fix"`, `pnpm test`) pass;
   - `KITCHEN_CREW_GUARD=off` allows everything;
   - poison-taster writing `src/app/page.tsx` is denied and writing `src/app/page.test.tsx` is allowed;
   - other agents writing `src/app/page.tsx` are allowed;
   - malformed input fails open.
3. All hook tests pass, and `shellcheck` reports no errors.
4. Loading the plugin from this checkout in a scratch project that has a v0.1.0 `CLAUDE.md` (no version marker, no new sections): `/kitchen-crew:cook` runs without errors, and `/kitchen-crew:upgrade` detects version 0.1.0 and proposes the new sections without overwriting filled-in values.
5. `plugin.json` version is `0.2.0`, and `CHANGELOG.md` has 0.1.0 and 0.2.0 entries, each with the "Project changes needed" line.
6. All new and changed `.md` files are in English.

## Out of scope

- Splitting checklists into per-stack skills for other stacks.
- A plugin icon and submission to Anthropic's plugin directory.
- An `examples/` folder (it needs output from real runs; add it after using v0.2.0).
- Blocking database writes that bypass the Supabase CLI (for example raw `psql` against a production URL). Note this limitation in the README.

## How to work

- Work on a branch named `release/0.2.0`. Commit in logical steps. Do not push, tag, or publish; the maintainer reviews and pushes.
- Test the plugin from this checkout using the local-loading method in the current docs, not the installed v0.1.0 copy.
- When done, report: files changed, test and validation results, anything you could not verify, and any deviation from this spec with the reason.
