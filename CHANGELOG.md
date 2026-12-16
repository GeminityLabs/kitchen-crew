# Changelog

All notable changes to the kitchen-crew plugin. Each entry says whether projects set up with `/kitchen-crew:setup` need changes. When they do, run `/kitchen-crew:upgrade` in each project after updating the plugin.

## 0.3.0

**Project changes needed: no.**

### Added

- Antigravity plugin, generated into `plugins/kitchen-crew-antigravity/` (agents, skills, hooks, native manifest). Install it with `agy plugin install`; see the README.
- Generator `scripts/build-antigravity.mjs` with a `--check` mode for CI.
- Command guard `--platform antigravity` (deny for subagents, `force_ask` in the main session); the Claude Code behaviour is unchanged.
- Parity tests that run the same commands through both input formats, and generator tests.

### Changed

- Skills and agents read `CLAUDE.md`, or `AGENTS.md` when there is no `CLAUDE.md`. The generated Antigravity plugin reads `AGENTS.md` first, and its setup asks before creating `AGENTS.md` next to an existing `CLAUDE.md`.
- The Antigravity generator resolves `--src`/`--out` against the repo root and refuses to delete an `--out` folder that does not look generated.
- Plugin and marketplace descriptions are platform-neutral.
- CI checks that the generated plugin is up to date, parses the generated JSON, runs the build tests, and validates the Antigravity plugin with `agy` (the install is non-blocking; validation runs when `agy` is installed).

## 0.2.3

**Project changes needed: no.**

### Added

- Command guard (`guard-commands.mjs`):
  - Resolves and recursively scans `package.json` scripts (`npm`, `pnpm`, `yarn`, `bun`, including `pre`/`post` hooks, directory options `--prefix`/`-C`/`--dir`/`--cwd`, and workspace filters via `pnpm-workspace.yaml` or `workspaces`), with cycle protection.
  - Guards `turbo` (resolving workspace scripts when possible), `nx` targets, `make` targets, and script files (scanning in-project shell scripts, and applying a word-part name check for `deploy`, `release`, `publish`, `ship`, and `promote` when a body cannot be inspected).
  - Guards `gh api` merge/release REST calls (`PUT .../pulls/<n>/merge`, `POST .../merges` or `.../releases`, following `GET`/`POST` method defaults) and `gh api graphql` mutations (`mergePullRequest`, `enablePullRequestAutoMerge`, `createRelease`).

### Changed

- `README.md`: documented the expanded command guard, the name check, updated limitations, and noted that manual installation excludes safety hooks and `/kitchen-crew:*` commands.

## 0.2.2

**Project changes needed: optional.** Projects keep working without changes. To use the backlog:

1. Run `/kitchen-crew:upgrade` to add the Backlog column and the "Capture an idea" steps to `CLAUDE.md`.
2. In the GitHub web UI, add a `Backlog` option as the first one in the board's `Status` field.

### Added

- Backlog column on the board, before Spec, for ideas that are not specced yet.
- `/kitchen-crew:spec #<issue>` starts a spec from a backlog issue: it reads the issue, adds an `Issue: #<n>` line to the spec, comments the spec link on the issue, and moves it to Spec. The link comment is posted even when board tracking is off; the move needs tracking. It never edits the issue itself. Only `#<n>` counts as an issue; a bare number is part of the description.

### Changed

- `/kitchen-crew:cook` finds the task's issue from the spec's `Issue:` line first (if that issue is open), then by searching open issues' bodies and comments, asking you when several match.
- CLAUDE.md template marker is now 0.2.2.

## 0.2.1

**Project changes needed: no.**

### Changed

- `poison-taster` may also write verification reports: files ending in `.verify.md` anywhere under the project's `docs/specs/`. It still cannot edit the specs themselves.
- `/kitchen-crew:cook` has poison-taster write `docs/specs/<name>.verify.md` in the Verify step, passes it to michelin-judge, and lists it in the summary.

## 0.2.0

**Project changes needed: no.** Projects set up with 0.1.0 keep working without changes to `CLAUDE.md` or `scripts/`. Optionally, run `/kitchen-crew:upgrade` to add the new "kitchen-crew commands" section and the template version marker.

### Added

- Safety hooks (plugin level, `PreToolUse`):
  - Push, merge, release, deploy, and publish commands (`git push`, `gh pr merge`, `vercel deploy`, bare `vercel`, `railway up`, `supabase db push`, `eas build`, `npm publish`, and others) are denied for subagents and need confirmation in the main session. Matches commands inside chains, `bash -c`, `$(...)`, shell blocks, and wrappers such as `npx` and `pnpm exec`. Covers the Bash and PowerShell tools.
  - `poison-taster` may only write test files, fixtures, mocks, and test configs.
  - `michelin-judge` may only write to its own memory folder.
  - `KITCHEN_CREW_GUARD=off` turns the hooks off.
- `/kitchen-crew:spec`: asks up to 5 questions, then writes a spec to `docs/specs/`.
- `/kitchen-crew:cook`: runs the full workflow for one spec. Works with a 0.1.0 `CLAUDE.md`.
- `/kitchen-crew:upgrade`: brings a project's `CLAUDE.md` and `scripts/set-stage.sh` up to the current templates, one approved change at a time.
- Version marker at the top of the `CLAUDE.md` template.
- CI: manifest validation, shellcheck, and hook tests.

### Changed

- `michelin-judge`: runs on `opus`, at most 30 turns, with project memory (`.claude/agent-memory/kitchen-crew-michelin-judge/`) to track recurring issues.
- `master-chef`: runs on `sonnet`, at most 80 turns.
- `poison-taster`: runs on `sonnet`, at most 50 turns.
- Owner and author are now GeminityLabs; `plugin.json` has `homepage` and `repository`.

### Requirements

- The hooks run with Node.js. Without `node` on the `PATH`, they fail open: the safety rails are off and the prompts are the only guard.

## 0.1.0

**Project changes needed: yes (first install).** Run `/kitchen-crew:setup` in each project.

### Added

- Subagents: `master-chef` (coder), `poison-taster` (QA/tester), and `michelin-judge` (code reviewer).
- `/kitchen-crew:setup`: adds the `CLAUDE.md` template, `scripts/set-stage.sh`, and `docs/specs/`.
- Spec-first workflow tracked on GitHub Projects.
