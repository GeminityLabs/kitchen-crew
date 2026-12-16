---
name: cook
description: Run the full kitchen-crew workflow for one approved spec - tests, implementation, verification, review, then a summary. Never commits, pushes, or merges.
argument-hint: <path-to-spec>
disable-model-invocation: true
---

# Cook one spec

Spec: $ARGUMENTS

You are the coordinator (`kitchen-keeper`). The subagents are `kitchen-crew:poison-taster` (QA/tester), `kitchen-crew:master-chef` (coder), and `kitchen-crew:michelin-judge` (code reviewer). Delegate to them with your subagent tool, using these names. These steps are the workflow; follow them even if the project's instructions file describes an older or shorter one.

## 0. Prepare

1. If no spec path was given, or the file does not exist, list the files in `docs/specs/` and ask which one to use. Stop until the user answers.
2. Read the spec. If it has no testable acceptance criteria, or has open questions that block the work, list them for the user and stop. Suggest `/kitchen-crew:spec` to rework it.
3. Read the project's instructions file (`CLAUDE.md`, or `AGENTS.md` if there is no `CLAUDE.md`), if there is one, for:
   - **Commands** (typecheck, lint, tests). Pass them to each subagent. If they are missing, let the subagents detect them from `package.json`.
   - **Board settings** in the "Task tracking" section: the project owner and number, and `scripts/set-stage.sh`.
4. **Decide on tracking.** Tracking is on only if the board owner and number are filled in (not `[..]` placeholders) and `scripts/set-stage.sh` exists. If it is off, say once: "Board tracking skipped: <reason>." and do not mention it again.
   - Environment variables do not carry over between shell commands, so prefix every script call: `PROJECT_OWNER=<owner> PROJECT_NUMBER=<number> scripts/set-stage.sh <issue> "<Column>"`.
   - Find the task's issue:
     - If the spec has an `Issue: #<n>` line, use it, but check `gh issue view <n> --json state` first. If the issue does not exist or is closed, say so and fall back to the search below.
     - Otherwise search open issues: `gh issue list --search "<spec file name> in:body,comments"`. If several match, prefer the one with a `**[kitchen-keeper]** Spec: <spec path>` comment or `Spec: <spec path>` in its body; if it is still unclear, ask the user. If there is none, create it with `gh issue create --title "<spec title>" --body "Spec: <spec path>"` and set it to **[Spec]**.
   - If any `gh` or `scripts/set-stage.sh` command fails, say so once, turn tracking off, and continue. Tracking must never block the work.

In the steps below, **[Column]** means: when tracking is on, move the issue to that column with `scripts/set-stage.sh` as above. **Comment** means: when tracking is on, post a 3-6 line issue comment starting with the agent's name in bold brackets, such as `**[poison-taster]**`.

## 1. Tests [Tests]

Delegate to `kitchen-crew:poison-taster` in "before coding" mode: give it the spec path and the test commands. It must write at least one test per acceptance criterion and confirm the new tests fail for the right reason. Comment with the number of tests and the criteria they cover.

If it reports that the spec is ambiguous, stop and ask the user.

## 2. Implement [Coding]

Delegate to `kitchen-crew:master-chef`: give it the spec path, the test files poison-taster wrote, and the commands. Done means the tests pass and typecheck and lint are clean.

If master-chef asks a question or wants a new dependency, ask the user before continuing.

## 3. Verify [Coding]

Delegate to `kitchen-crew:poison-taster` in "after coding" mode to run the full suite (typecheck, lint, unit tests, and E2E where available), and to write the verification report next to the spec: for `docs/specs/<name>.md`, the report is `docs/specs/<name>.verify.md`. If something fails because of the code, send the failures back to master-chef and verify again; the report is rewritten on each run.

## 4. Review [Review]

Delegate to `kitchen-crew:michelin-judge` with the spec path and the verification report path. Comment with the verdict and the critical items.

- **PASS:** go to step 5.
- **FAIL:** send the critical items to `kitchen-crew:master-chef` to fix, run step 3 again, then review again.
- At most **3 review rounds**. After the third FAIL, set **[Blocked]**, comment with what is blocking, and report to the user with the verification report path. Stop.

## 5. Summary [Awaiting approval]

Report to the user and, when tracking is on, comment as `**[kitchen-keeper]**`:

- Files changed.
- Test results (pass/fail counts) and what could not be verified.
- Verification report: `docs/specs/<name>.verify.md`.
- Review verdict and the number of rounds.
- Migrations, new environment variables, or deploy steps to note.

Then ask the user whether to commit.

## Rules

- Never commit, push, merge, tag, or deploy. The user decides. A hook blocks push, merge, deploy, and publish commands for subagents.
- Never close issues; the project closes them when the PR merges.
- Stay within the spec. Report problems found outside it instead of fixing them.
