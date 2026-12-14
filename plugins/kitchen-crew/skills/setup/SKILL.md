---
name: setup
description: Set up the kitchen-crew workflow in the current repository - adds the CLAUDE.md template, the board script, and the specs folder. Use when the user asks to set up or install kitchen-crew in a project.
disable-model-invocation: true
---

# Set up kitchen-crew in this repository

The templates live in the `templates/` folder next to this SKILL.md.

## Steps

1. **Check the location.** Confirm the current directory is the root of a git repository (`git rev-parse --show-toplevel`). If not, stop and tell the user.

2. **CLAUDE.md**
   - If the repo has no `CLAUDE.md`, copy `templates/CLAUDE.md` to the repo root.
   - If it already has one, do not overwrite it. Show the user which sections from the template are missing (Workflow, kitchen-crew commands, Task tracking, Hard rules), and add them only after the user agrees.

3. **Board script.** Copy `templates/scripts/set-stage.sh` to `scripts/set-stage.sh` and make it executable. If the file already exists, ask before replacing it.

4. **Specs folder.** Create `docs/specs/` with a `.gitkeep` if it does not exist.

5. **Fill in the template.** Read `package.json`, the lockfile, and the folder layout to fill what you can detect: stack versions, directory structure, and commands. Leave anything you cannot detect as a `[..]` placeholder. Delete stack sections that clearly do not apply (for example the mobile section in a repo with no Expo app), and tell the user which ones you removed.

6. **GitHub Projects.** Ask the user for the board's owner (`@me` or an org name) and project number, and write them into the "Task tracking" section. If they have no board yet, give them these steps instead of running them:

   ```
   gh auth refresh -s project
   gh project create --owner "@me" --title "Dev board"
   ```

   Then, in the GitHub web UI, set the project's `Status` field options to exactly: Backlog, Spec, Tests, Coding, Review, Awaiting approval, Blocked, Done.

7. **Report.** List the files created or changed and the placeholders still left for the user to fill. Do not commit; let the user review first.
