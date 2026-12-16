---
name: spec
description: Write a task spec in docs/specs/ after asking the user a few focused questions, optionally starting from a backlog issue. Use when the user wants to plan or specify a feature or fix before coding. Never writes code.
argument-hint: <short description> | #<issue>
---

# Write a spec

Task: $ARGUMENTS

If the task above is empty, ask the user what the spec is for and stop until they answer.

If the task starts with `#` followed by a number (such as `#12`, optionally followed by more text), this is **issue mode**: the spec starts from that backlog issue. A number without `#` (such as `404 page redesign`) is part of the description, not an issue. Otherwise the task text is the description.

## Steps

1. **Read context.** Read the project's instructions file (`CLAUDE.md`, or `AGENTS.md` if there is no `CLAUDE.md`) for the stack, structure, and conventions, and the code related to the task, so your questions are specific. Look at existing files in `docs/specs/` and follow their style if there are any.
   - In issue mode, read the issue with `gh issue view <n> --comments` and use its title, body, and comments as the starting description. If `gh` fails or the issue does not exist, say so and ask the user to describe the task instead; then continue without issue mode.

2. **Ask questions.** Ask the user at most 5 focused questions, all in one message. Ask only what you cannot answer from the code or the issue: expected behavior, edge cases, who can do what, what is out of scope. Offer a sensible default for each question so the user can reply "defaults". Wait for the answers.

3. **Write the spec** to `docs/specs/<kebab-name>.md`, where `<kebab-name>` is a short kebab-case name for the task. If the file already exists, ask before overwriting. Use exactly these sections. In issue mode only, add a line `Issue: #<n>` (the real number) between the title and `## Goal`; otherwise leave that line out.

   ```markdown
   # Spec: <title>

   ## Goal
   One or two sentences: what changes for the user and why.

   ## Scope
   What will be built or changed, as a short list.

   ## Acceptance criteria
   1. Numbered, each one testable: a test can pass or fail on it.

   ## Out of scope
   What this task deliberately does not do.

   ## Open questions
   Anything still undecided. Write "None" if there is nothing.
   ```

4. **Link the issue (issue mode only).** Board tracking works as in `/kitchen-crew:cook`: it is on only if the "Task tracking" section of the project's instructions file has a real board owner and number (not `[..]` placeholders) and `scripts/set-stage.sh` exists.
   - Comment on the issue: `gh issue comment <n> --body "**[kitchen-keeper]** Spec: docs/specs/<kebab-name>.md"`. Do this even when board tracking is off: the user named the issue, and the comment is what links it to the spec.
   - When tracking is on, move the issue to Spec: `PROJECT_OWNER=<owner> PROJECT_NUMBER=<number> scripts/set-stage.sh <n> "Spec"`.
   - If tracking is off, or a command fails (for example the board has no Spec column), say once what was skipped and why, and continue. Tracking must never block the spec.

5. **Report.** Give the file path and a one-line summary, and suggest `/kitchen-crew:cook docs/specs/<kebab-name>.md` once the user approves the spec.

## Rules

- Never write or change code, tests, or config. This skill only writes the spec file and, in issue mode, comments on that one issue and moves it on the board.
- Never edit, close, or relabel the issue, and never create new issues. Without an issue reference, do not touch GitHub at all; `/kitchen-crew:cook` creates the issue after the spec is approved.
