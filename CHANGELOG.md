# Changelog

All notable changes to the kitchen-crew plugin. Each entry says whether projects set up with `/kitchen-crew:setup` need changes. When they do, run `/kitchen-crew:upgrade` in each project after updating the plugin.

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
