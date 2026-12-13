# kitchen-crew

A small AI dev team for [Claude Code](https://code.claude.com), with a spec-first workflow and task tracking on GitHub Projects.

| Agent | Role | What it does |
| --- | --- | --- |
| `kitchen-keeper` | Coordinator | The main Claude Code session. Runs the workflow, delegates, updates the board. |
| `master-chef` | Coder | Implements a task until the tests pass. Stays within the spec's scope. |
| `poison-taster` | QA / tester | Writes tests from the spec before coding, runs the full suite after. Never edits product code. |
| `michelin-judge` | Code reviewer | Reviews the diff against the spec and a stack-specific checklist. Read-only. |

The agents are tuned for this stack: TypeScript, Next.js, React Native with Expo, Chrome extensions (MV3), Supabase/Postgres, Redis, Vercel, Railway, with Vitest, Playwright, and Detox for testing. On another stack, edit the checklists in `plugins/kitchen-crew/agents/`.

## Workflow

```
Spec  ->  Tests  ->  Coding  ->  Review  ->  Awaiting approval  ->  Done
 you    poison-    master-    michelin-        you
        taster     chef       judge
                     ^           |
                     +-- FAIL ---+   (max 3 rounds, then Blocked)
```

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

## Install

### As a plugin (recommended)

In Claude Code:

```
/plugin marketplace add kryptopoo/kitchen-crew
/plugin install kitchen-crew@kitchen-crew
```

Then, in each project where you want the workflow:

```
/kitchen-crew:setup
```

This adds `CLAUDE.md`, `scripts/set-stage.sh`, and `docs/specs/` to the repo, and fills in what it can detect from your project.

As plugin agents, their full names carry the plugin prefix, such as `kitchen-crew:poison-taster`.

### Manual

Copy the files yourself:

```
cp plugins/kitchen-crew/agents/*.md ~/.claude/agents/
cp plugins/kitchen-crew/skills/setup/templates/CLAUDE.md  <your-repo>/CLAUDE.md
cp -r plugins/kitchen-crew/skills/setup/templates/scripts <your-repo>/
```

## GitHub Projects board (one-time)

```
gh auth refresh -s project
gh project create --owner "@me" --title "Dev board"
```

In the GitHub web UI, set the project's `Status` field options to exactly:
`Spec`, `Tests`, `Coding`, `Review`, `Awaiting approval`, `Blocked`, `Done`.

Then put the owner and project number into the "Task tracking" section of your `CLAUDE.md`.

## Usage

```
Write a spec for <feature> and save it to docs/specs/<name>.md
```

Review and approve the spec, then:

```
Implement docs/specs/<name>.md following the workflow
```

New to this? Start small: after making a change yourself, ask Claude to "use michelin-judge to review the current changes", then add the other agents as you get comfortable.

## Repository layout

```
.claude-plugin/marketplace.json        marketplace catalog
plugins/kitchen-crew/
  .claude-plugin/plugin.json           plugin manifest
  agents/                              master-chef, poison-taster, michelin-judge
  skills/setup/                        /kitchen-crew:setup and its templates
```

## License

[MIT](LICENSE)
