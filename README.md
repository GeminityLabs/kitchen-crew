# kitchen-crew

A small AI dev team for [Claude Code](https://code.claude.com) and Google Antigravity, with a spec-first workflow and task tracking on GitHub Projects.

| Agent | Role | What it does |
| --- | --- | --- |
| `kitchen-keeper` | Coordinator | The main Claude Code or Antigravity session. Runs the workflow, delegates, updates the board. |
| `master-chef` | Coder | Implements a task until the tests pass. Stays within the spec's scope. |
| `poison-taster` | QA / tester | Writes tests from the spec before coding, runs the full suite after. Never edits product code. |
| `michelin-judge` | Code reviewer | Reviews the diff against the spec and a stack-specific checklist. Read-only. |

The agents are tuned for this stack: TypeScript, Next.js, React Native with Expo, Chrome extensions (MV3), Supabase/Postgres, Redis, Vercel, Railway, with Vitest, Playwright, and Detox for testing. On another stack, edit the checklists in `plugins/kitchen-crew/agents/`.

## Workflow

```
(Backlog) ->  Spec  ->  Tests  ->  Coding  ->  Review  ->  Awaiting approval  ->  Done
 optional      you    poison-    master-    michelin-        you
                      taster     chef       judge
                                   ^           |
                                   +-- FAIL ---+   (max 3 rounds, then Blocked)
```

0. Optionally, ideas wait as issues in Backlog until you spec them.
1. You write and approve a spec in `docs/specs/`.
2. `poison-taster` writes tests from the spec.
3. `master-chef` implements until the tests pass; `poison-taster` runs the full suite.
4. `michelin-judge` reviews. On FAIL, the chef fixes and the judge reviews again.
5. You review the summary and decide whether to commit.

Each step moves the task's issue across the GitHub Projects board, and each agent's report is posted as an issue comment tagged with its name, such as `**[michelin-judge]** Round 2: PASS`.

### Safety rails

- No agent pushes, merges, or deploys. You do.
- No writes to production or staging databases; tests run on local Supabase.
- The reviewer has no write tools; the tester may only touch test files.
- On GitHub, agents may only create issues, comment, and update the board.

### Safety hooks

The plugin adds `PreToolUse` hooks, so the rails above are enforced, not just requested in prompts:

- **Push, merge, release, deploy, publish.** `git push`, `gh pr merge`, `gh release create`, `gh api` merge/release calls (`PUT .../pulls/<n>/merge`, `POST .../merges` or `.../releases`, and GraphQL `mergePullRequest`/`enablePullRequestAutoMerge`/`createRelease` mutations), `vercel deploy`, `vercel --prod`, `vercel promote`, bare `vercel` or `vercel <path>` (both deploy), `vercel redeploy`, `vercel rollback`, `railway up`/`deploy`/`redeploy`, `supabase db push`, `supabase db reset --linked` (or `--db-url`), `supabase functions deploy`, `supabase secrets set`, `eas build`/`submit`/`update`, `npm`/`pnpm`/`yarn publish`, package scripts (`npm`, `pnpm`, `yarn`, `bun`, including `pre`/`post` hooks and workspace filters), task runners (`turbo`, `nx`), `make`, and script files (`./scripts/...`, `bash`, `sh`, `source`, `node`). The hook looks through chains (`&&`, `;`, `|`), `bash -c "..."`, `$(...)`, `if`/`for` blocks, wrappers such as `npx`, `pnpm exec`, `sudo`, and `timeout`, and PowerShell `Invoke-Expression` and `Start-Process`, in both the Bash and PowerShell tools, and recursively scans readable `package.json` scripts and in-project shell scripts. When a command cannot be inspected directly—such as `make` targets, `nx` targets, non-shell scripts, or missing or unreadable `package.json` scripts—a name check catches names containing `deploy`, `release`, `publish`, `ship`, or `promote` as whole word parts (split on `:`, `-`, `_`, `.`, `/`).
  - From a subagent: **denied**, with a message telling the agent to report back to the main session.
  - From the main session: Claude Code **asks** you to confirm.
- **poison-taster writes only test files**: `*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `test/`, `e2e/`, `__mocks__/`, `fixtures/`, and Vitest, Playwright, and Detox configs, plus verification reports (`*.verify.md` under `docs/specs/`). It cannot edit the specs themselves.
- **michelin-judge writes only to its memory** in `.claude/agent-memory/kitchen-crew-michelin-judge/`.

Everything else passes through untouched. To turn the hooks off, start Claude Code with `KITCHEN_CREW_GUARD=off` in its environment.

The hooks need Node.js on the `PATH`. If a hook cannot run or gets input it does not understand, it lets the action through and prints a warning, so a broken hook never blocks your work.

**Limitations.** The hooks are a guard rail, not a sandbox:

- They do not catch shell aliases, commands run inside remote or container shells (`ssh host ...`, `docker run ...`), or `make` and task-runner targets with innocent names (such as `make all` running a deploy).
- They do not look inside non-shell scripts with innocent names (`node scripts/go.mjs`), scripts started through `run-s`, `npm-run-all`, or `concurrently`, the `bun <script>` shorthand, `yarn workspaces foreach`, `npm version` lifecycle scripts, or `gh api --input -` read from stdin.
- They do not stop database writes that bypass the Supabase CLI, such as `psql` against a production connection string.
- The write rules cover the Write and Edit tools only. poison-taster and michelin-judge also have Bash, so a shell command such as `sed -i` or `cat > file` can still change other files; their prompts forbid it, but no hook enforces it.

Keep production credentials out of the environment Claude runs in.

## Install

### As a plugin (recommended)

In Claude Code:

```
/plugin marketplace add GeminityLabs/kitchen-crew
/plugin install kitchen-crew@kitchen-crew
```

Then, in each project where you want the workflow:

```
/kitchen-crew:setup
```

This adds `CLAUDE.md`, `scripts/set-stage.sh`, and `docs/specs/` to the repo, and fills in what it can detect from your project.

As plugin agents, their full names carry the plugin prefix, such as `kitchen-crew:poison-taster`.

### Manual

Copying the files manually gives you the agents and the `CLAUDE.md` template only, with no safety hooks and no `/kitchen-crew:*` commands. The plugin install above is recommended.

```
cp plugins/kitchen-crew/agents/*.md ~/.claude/agents/
cp plugins/kitchen-crew/skills/setup/templates/CLAUDE.md  <your-repo>/CLAUDE.md
cp -r plugins/kitchen-crew/skills/setup/templates/scripts <your-repo>/
```

## Antigravity

The same agents, skills, and command guard also run in Google Antigravity (checked on the `agy` CLI 1.5.31). The Antigravity plugin is generated from `plugins/kitchen-crew/` into `plugins/kitchen-crew-antigravity/`.

```
agy plugin install https://github.com/GeminityLabs/kitchen-crew/tree/main/plugins/kitchen-crew-antigravity
```

Then, in each project:

```
/kitchen-crew:setup
```

On Antigravity, setup writes `AGENTS.md` instead of `CLAUDE.md`, because Antigravity reads `AGENTS.md`, not `CLAUDE.md`. If the repo already has a `CLAUDE.md` but no `AGENTS.md`, setup asks before creating `AGENTS.md` and offers to copy your `CLAUDE.md` content into it. Skills and agents read `AGENTS.md` first, and `/kitchen-crew:upgrade` upgrades `AGENTS.md` first. The other commands work the same.

**What works the same**

- The four skills and the three agents.
- The command guard: guarded commands are denied for subagents and use `force_ask` in the main session, which `agy -p` auto-denies.
- `KITCHEN_CREW_GUARD=off` turns the guard off.

**Differences and gaps**

- No write-limit hooks. michelin-judge has no write tools and no memory; poison-taster's test-only rule is in its prompt only.
- `manage_task send_input` (typing into a running shell) is not guarded.
- Hooks are verified only in the `agy` CLI. The IDE and App are unverified.
- Models are mapped: `opus` to `pro`, `sonnet` to `flash`.
- Agent memory and `maxTurns` are Claude-only.

**Warning:** do not install `plugins/kitchen-crew` or use `agy plugin import claude`. In `agy` 1.5.31 the conversion drops the hook script and skips the agents, so the guards are silently off. Install the generated plugin above.

## GitHub Projects board (one-time)

```
gh auth refresh -s project
gh project create --owner "@me" --title "Dev board"
```

In the GitHub web UI, set the project's `Status` field options to exactly:
`Backlog`, `Spec`, `Tests`, `Coding`, `Review`, `Awaiting approval`, `Blocked`, `Done`.

Then put the owner and project number into the "Task tracking" section of your `CLAUDE.md`.

Already have a board from 0.2.1 or earlier? Add a `Backlog` option as the first one in the same field. Boards without it keep working; only the manual `scripts/set-stage.sh <n> "Backlog"` step fails, and it lists the columns the board has.

## Usage

| Command | What it does |
| --- | --- |
| `/kitchen-crew:setup` | Adds the workflow files to a project (once per project). |
| `/kitchen-crew:spec <short description>` | Asks up to 5 questions, then writes `docs/specs/<name>.md`. Never writes code. |
| `/kitchen-crew:spec #<issue>` | Same, starting from a backlog issue. Comments the spec link on the issue and, when board tracking is on, moves it to Spec. |
| `/kitchen-crew:cook <path-to-spec>` | Runs the workflow for one spec: tests, code, verify, review (max 3 rounds), summary. Never commits, pushes, or merges. |
| `/kitchen-crew:upgrade` | After a plugin update, compares your `CLAUDE.md` and `scripts/set-stage.sh` with the new templates and applies the changes you approve, one by one. |

A typical task:

```
/kitchen-crew:spec add password reset by email
```

Or capture ideas in the Backlog column first (`gh issue create`, then `scripts/set-stage.sh <n> "Backlog"`) and spec one later with `/kitchen-crew:spec #<n>`.

Review and approve the spec, then:

```
/kitchen-crew:cook docs/specs/password-reset.md
```

`cook` and `upgrade` only run when you call them; Claude does not start them on its own.

New to this? Start small: after making a change yourself, ask Claude to "use michelin-judge to review the current changes", then add the other agents as you get comfortable.

## Updating

```
claude plugin update kitchen-crew@kitchen-crew
```

Restart Claude Code (or run `/reload-plugins`), then check [CHANGELOG.md](CHANGELOG.md). If the entry says **Project changes needed: yes**, run `/kitchen-crew:upgrade` in each project. It shows each change and applies only the ones you approve, keeping your own edits and filled-in values.

## Development

Load the plugin from a checkout instead of the installed copy:

```
claude --plugin-dir ./plugins/kitchen-crew
```

Checks (also run in CI):

```
claude plugin validate .
claude plugin validate plugins/kitchen-crew
node --test "tests/hooks/*.test.mjs" "tests/build/*.test.mjs"
node scripts/build-antigravity.mjs --check
shellcheck plugins/kitchen-crew/skills/setup/templates/scripts/set-stage.sh
```

### Contributing

Edit only `plugins/kitchen-crew/`, then run `node scripts/build-antigravity.mjs`. CI fails if `plugins/kitchen-crew-antigravity/` is stale.

## Repository layout

```
.claude-plugin/marketplace.json        marketplace catalog
plugins/kitchen-crew/
  .claude-plugin/plugin.json           plugin manifest
  agents/                              master-chef, poison-taster, michelin-judge
  hooks/                               safety hooks (hooks.json and Node scripts)
  skills/setup/                        /kitchen-crew:setup and its templates
  skills/spec/, cook/, upgrade/        the other slash commands
plugins/kitchen-crew-antigravity/        generated Antigravity plugin (do not edit)
tests/hooks/                           hook tests (node --test)
scripts/build-antigravity.mjs          generator for the Antigravity plugin
tests/build/                           generator tests
CHANGELOG.md                           release notes
```

## License

[MIT](LICENSE)
