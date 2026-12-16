---
name: upgrade
description: Bring a project's kitchen-crew files (instructions file, scripts/set-stage.sh) up to the current plugin templates, one approved change at a time, keeping the user's own edits.
disable-model-invocation: true
---

# Upgrade kitchen-crew project files

Current templates:

- `${CLAUDE_PLUGIN_ROOT}/skills/setup/templates/CLAUDE.md`
- `${CLAUDE_PLUGIN_ROOT}/skills/setup/templates/scripts/set-stage.sh`

## Steps

1. **Check the location.** Run `git rev-parse --show-toplevel` and work in that folder. If it is not a git repository, stop and tell the user. The project's instructions file is `CLAUDE.md`, or `AGENTS.md` if there is no `CLAUDE.md`. If the repo has no instructions file and no `scripts/set-stage.sh`, it was never set up: suggest `/kitchen-crew:setup` and stop.

2. **Detect versions.**
   - Project version: the first line of the project's instructions file that matches `<!-- kitchen-crew template: X.Y.Z -->`. If there is no marker, the project is on **0.1.0**.
   - Template version: the same marker in the current template.
   - Tell the user both, for example: "Project: 0.1.0 (no marker). Templates: 0.2.0."
   - If the versions match and step 3 finds no differences, say the project is up to date and stop.

3. **Compare, without changing anything yet.**
   - **Instructions file:** compare section by section, using the `##` headings as keys.
     - *Missing:* a template section with no heading of the same name in the project.
     - *Outdated:* a section present in both, where the template has added rules, steps, or commands that the project's version lacks. Ignore differences in `[..]` placeholders, filled-in values (stack, commands, board owner and number, conventions), and wording the user changed.
     - Sections the user added, or deleted on purpose (such as a stack section that does not apply), are theirs. Never propose removing a user section. Mention a deleted template section only if it is one of: Workflow, kitchen-crew commands, Task tracking, Hard rules.
     - *Marker:* propose adding or updating the version marker as the first line.
   - **scripts/set-stage.sh:** if it is missing, propose adding it. If it differs from the template, show a short diff summary, and point out any lines the user seems to have customized.

4. **List the proposed changes** as a numbered list: file, section, and what would change, in one line each.

5. **Apply one change at a time.** For each item, show the exact text to add or replace and ask "Apply change N? (yes / no / edit)". Apply it only after "yes". On "edit", use the user's version. Skip on "no".
   - Insert a missing section where it sits in the template order (after the section that precedes it in the template).
   - For an outdated section, merge: add the new template lines, and keep every filled-in value and user edit. Never replace a filled-in value with a `[..]` placeholder.
   - Update the marker last, and only after the user has decided on every other item, so a partial upgrade can be resumed.

6. **Report.** List what was applied and what was skipped. Do not commit; let the user review the diff.

## Rules

- Never overwrite a whole file.
- Never change anything without the user's "yes" for that item.
- Only touch the instructions file and `scripts/set-stage.sh`.
