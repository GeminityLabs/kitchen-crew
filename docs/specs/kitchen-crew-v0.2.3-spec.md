# Spec: kitchen-crew v0.2.3

## Goal

Close the most realistic gaps in the command guard, and make the README clear about what the manual install lacks. No workflow changes.

## Context

- The command guard is `plugins/kitchen-crew/hooks/guard-commands.mjs`, with tests in `tests/hooks/guard-commands.test.mjs`. Run tests with `node --test "tests/hooks/*.test.mjs"` (see `docs/claude-code-notes.md`).
- In 0.2.2, these run with no decision for both subagents and the main session: `pnpm run deploy`, `npm run release`, `make deploy`, `./scripts/deploy.sh`, `turbo run deploy`, `gh api -X PUT repos/o/r/pulls/1/merge`. In projects on this stack, deploys usually sit behind package scripts (for example `"deploy": "vercel --prod"`), so this is the most likely way a guarded command gets through.
- The hook input has `cwd`; `CLAUDE_PROJECT_DIR` may also be set.
- All `.md` files are written in English.

## Hard constraints

- **No new false positives on everyday commands.** These must still pass with no decision: `pnpm test`, `pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm install`, `pnpm add zod`, `npm run typecheck`, `npm start`, `yarn test`, `bun run dev`, `make test`, `make build`, `./scripts/setup.sh`, `turbo run build`, `gh api repos/o/r/pulls`, `gh api -X POST repos/o/r/issues/1/comments`.
- **Fail open, as today.** Unreadable or malformed `package.json`, missing files, or parse errors must not block anything; fall back to the name check below where it applies.
- **Stay fast and dependency-free.** No npm packages. Read at most the files needed, skip files over 256 KB, and keep the existing depth limit for nested resolution.
- The decision rules do not change: guarded commands are denied for subagents and asked in the main session.

## Scope

### 1. Package scripts

When a segment runs a package script, resolve the script body from `package.json` and scan it with the same guard logic, recursively.

**Recognize these forms:**

- `npm run <name>`, `npm run-script <name>`, and npm's direct script commands (`npm start`, `npm test`, `npm stop`, `npm restart`).
- `pnpm run <name>`, and `pnpm <name>` when `<name>` is not a pnpm built-in command.
- `yarn run <name>`, and `yarn <name>` when `<name>` is not a yarn built-in command.
- `bun run <name>`.
- Options that change the package directory: `--prefix`, `-C`, `--dir`, `--cwd`.

**Resolution:**

- Find `package.json` in the directory given by those options, else in the hook's `cwd`, else in `CLAUDE_PROJECT_DIR`.
- Scan the body of `<name>`, plus npm-style `pre<name>` and `post<name>` when they exist.
- A script that calls other scripts (`pnpm build && pnpm deploy:prod`) is resolved again, up to the existing depth limit. Guard against cycles.

**Workspace filters** (`pnpm --filter <pkg> <name>`, `pnpm -r <name>`, `yarn workspace <pkg> <name>`, `npm run <name> -w <pkg>`): find workspace packages from `pnpm-workspace.yaml` or the `workspaces` field of the root `package.json`, and scan `<name>` in every matching package. If the packages cannot be found, use the name check.

### 2. Task runners, make, and script files

These cannot always be resolved to a command, so they use a **name check**: a task, target, or file whose name contains `deploy`, `release`, `publish`, `ship`, or `promote` as a whole word part (split on `:`, `-`, `_`, `.`, `/`) counts as guarded.

- `turbo run <task>` and `turbo <task>`: resolve `<task>` as a package script in the root and workspace packages when possible; otherwise use the name check.
- `nx run <project>:<target>` and `nx <target> <project>`: name check on the target.
- `make <target>`: name check on each target. Do not parse Makefiles.
- Script files run directly or through a shell, such as `./scripts/deploy.sh`, `bash scripts/release.sh`, `sh ./ship.sh`, or `node scripts/publish.mjs`: if the file is inside the project and is a shell script, read and scan it as a bash command. Otherwise use the name check on the file name.

The name check also applies to a package script whose body cannot be read (missing `package.json`, unknown workspace). When the body *can* be read, decide by the body only, so a script named `release:notes` that runs `node scripts/notes.mjs` passes.

### 3. GitHub API calls

Guard `gh api` requests that merge or release:

- `PUT` to a path ending in `/pulls/<n>/merge`.
- `POST` to a path ending in `/merges` or `/releases`.
- `gh api graphql` whose query contains the `mergePullRequest`, `enablePullRequestAutoMerge`, or `createRelease` mutation names. Read the query from `-f query=...`, `-F query=...`, or `--input` when it is a file inside the project.

Read the method from `-X` or `--method` (any case). `gh api` defaults to `GET`, or to `POST` when fields are passed with `-f`, `-F`, or `--input`; follow that default.

### 4. README

- **Manual install:** state that copying the files gives the agents and the `CLAUDE.md` template only, with no safety hooks and no `/kitchen-crew:*` commands, and recommend the plugin install.
- **Safety hooks:** add package scripts, task runners, `make`, script files, and `gh api` merge/release calls to the list of what is caught, and describe the name check in one sentence.
- **Limitations:** update the list. Keep what still applies: aliases, remote or container shells, `make` targets and task-runner targets with innocent names, database writes that bypass the Supabase CLI, and Bash writes by poison-taster and michelin-judge.

### 5. Release

- Bump `version` in `plugins/kitchen-crew/.claude-plugin/plugin.json` to `0.2.3`.
- Add a 0.2.3 entry to `CHANGELOG.md` with **"Project changes needed: no."**
- Do not change the `CLAUDE.md` template or its version marker; the template is unchanged.

## Acceptance criteria

1. `claude plugin validate .` and `claude plugin validate plugins/kitchen-crew` pass.
2. All existing tests still pass.
3. New tests, using temporary project folders with their own `package.json`, workspace files, and scripts, cover at least:
   - `pnpm run deploy`, `pnpm deploy`, `npm run deploy`, `yarn deploy`, and `bun run deploy` where `"deploy": "vercel --prod"`: denied for a subagent, asked in the main session.
   - A script chain: `"ship": "pnpm build && pnpm deploy:prod"` with `"deploy:prod": "railway up"`: caught.
   - npm `predeploy`/`postdeploy` containing a guarded command: caught.
   - A script cycle (`"a": "pnpm b"`, `"b": "pnpm a"`): no hang, no crash, no decision.
   - `pnpm --filter web deploy` where only `apps/web/package.json` has a guarded `deploy`: caught.
   - `"release:notes": "node scripts/notes.mjs"` run with `pnpm release:notes`: passes, because the body is readable and safe.
   - A package script run with no `package.json` present and a name matching the name check: caught. With a non-matching name: passes.
   - `turbo run deploy` resolved through a workspace script, and `turbo run deploy` with no resolvable script (name check): caught.
   - `nx run web:deploy`, `nx deploy web`, `make deploy`, `make release-prod`: caught. `make test`: passes.
   - `./scripts/deploy.sh` whose content is `echo hi`: passes (content readable and safe). `./scripts/go.sh` containing `git push`: caught. A missing `./scripts/deploy.sh`: caught by the name check.
   - `gh api -X PUT repos/o/r/pulls/1/merge`, `gh api --method post repos/o/r/releases -f tag_name=v1`, and a `gh api graphql` call with a `mergePullRequest` mutation: caught. The `gh api` reads listed in the hard constraints: pass.
   - Every command in the "no new false positives" list: passes.
   - Malformed `package.json` and a `package.json` over 256 KB: the hook fails open for body resolution and still applies the name check.
4. `shellcheck` reports no errors.
5. `plugin.json` version is `0.2.3`, and `CHANGELOG.md` has a 0.2.3 entry with "Project changes needed: no."
6. The README changes in section 4 are made.

## Out of scope

- Parsing Makefiles, `turbo.json` pipelines, or `nx` project configs.
- Resolving shell aliases and functions.
- Guarding Bash writes by poison-taster and michelin-judge.
- Notes about the old repository address.

## How to work

- Work on a branch named `release/0.2.3`. Commit in logical steps. Do not push, tag, or publish.
- Use poison-taster to write the new tests from the acceptance criteria first, then implement, then have michelin-judge review.
- When done, report: files changed, test and validation results, anything you could not verify, and any deviation from this spec with the reason.
