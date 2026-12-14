---
name: spec
description: Write a task spec in docs/specs/ after asking the user a few focused questions. Use when the user wants to plan or specify a feature or fix before coding. Never writes code.
argument-hint: <short description>
---

# Write a spec

Task: $ARGUMENTS

If the task above is empty, ask the user what the spec is for and stop until they answer.

## Steps

1. **Read context.** Read the project's `CLAUDE.md` (stack, structure, conventions) and the code related to the task, so your questions are specific. Look at existing files in `docs/specs/` and follow their style if there are any.

2. **Ask questions.** Ask the user at most 5 focused questions, all in one message. Ask only what you cannot answer from the code: expected behavior, edge cases, who can do what, what is out of scope. Offer a sensible default for each question so the user can reply "defaults". Wait for the answers.

3. **Write the spec** to `docs/specs/<kebab-name>.md`, where `<kebab-name>` is a short kebab-case name for the task. If the file already exists, ask before overwriting. Use exactly these sections:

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

4. **Report.** Give the file path and a one-line summary, and suggest `/kitchen-crew:cook docs/specs/<kebab-name>.md` once the user approves the spec.

## Rules

- Never write or change code, tests, or config. This skill only writes the spec file.
- Do not create issues or touch the project board; `/kitchen-crew:cook` does that after the spec is approved.
