<!-- kitchen-crew template: 0.2.2 -->
# [Project name]

<!-- Shared template. Put this file at the repo root, fill in the [..] placeholders, and delete sections that do not apply. -->

[One or two sentences: what the project does and for whom.]

## Stack

- Language: TypeScript (strict)
- Web: Next.js [version, App Router or Pages Router]
- Mobile: React Native with Expo [SDK version, Expo Router or React Navigation]
- Extension: Chrome extension, Manifest V3 [build tool]
- Data: Supabase (Postgres, Auth, Storage), Redis
- Testing: Vitest (unit/component/integration), Playwright (web and extension E2E), Detox (mobile E2E)
- Deploy: Vercel (Next.js), Railway ([workers, API, Redis...]), EAS (mobile builds)

## Directory structure

```
[fill in the real structure, for example:]
apps/web          Next.js
apps/mobile       Expo app
apps/extension    Chrome extension
packages/shared   shared types, validation, logic
supabase/         migrations, seed, config
docs/specs/       one spec per task
```

## Commands

```
Install:          [pnpm install]
Dev:              [pnpm dev]
Typecheck:        [pnpm typecheck]
Lint:             [pnpm lint]
Unit tests:       [pnpm vitest run]
Web E2E:          [pnpm playwright test]
Mobile E2E build: [detox build --configuration <name>]
Mobile E2E run:   [detox test --configuration <name>]
Supabase local:   [supabase start]
New migration:    [supabase migration new <name>]
Generate DB types:[supabase gen types typescript --local > ...]
Add native dep:   [npx expo install <package>]
```

## Workflow

The main session acts as the coordinator, called `kitchen-keeper`. The subagents are `master-chef` (coder), `poison-taster` (QA/tester), and `michelin-judge` (code reviewer); when they are installed as the kitchen-crew plugin, their full names carry the plugin prefix, such as `kitchen-crew:poison-taster`. Every task goes through these steps, in order. The board column to set at each step is shown in brackets (see "Task tracking" below).

Ideas that are not specced yet live as issues in [Backlog]. `/kitchen-crew:spec #<issue>` turns one into a spec.

1. **Spec** [Spec]. Each task has a file in `docs/specs/` with: goal, scope, acceptance criteria, and what is out of scope. If there is no spec or it is ambiguous, ask the user before any coding starts. Once the user approves the spec, create the task's issue, unless the spec has an `Issue: #<n>` line (it came from the backlog and already has one).
2. **Tests first** [Tests]. Delegate to `poison-taster` to write tests from the spec.
3. **Code** [Coding]. Implement until the tests pass (the main session does it, or delegates to `master-chef`).
4. **Verify** [Coding]. Delegate to `poison-taster` to run the full suite.
5. **Review** [Review]. Delegate to `michelin-judge`. On a FAIL verdict, fix the critical items and review again. At most 3 rounds; after that, set the task to [Blocked] and report to the user.
6. **Human approval** [Awaiting approval]. Summarize the changes, test results, and review results for the user. Commit only when the user agrees.
7. **Done** [Done]. Set automatically when the issue is closed (for example by a merged PR that says `Closes #<number>`). Do not close issues yourself.

## kitchen-crew commands

- `/kitchen-crew:spec <short description>` or `/kitchen-crew:spec #<issue>`: ask a few questions, then write a spec to `docs/specs/`. With a backlog issue, it links the spec to the issue and moves it to [Spec].
- `/kitchen-crew:cook <path-to-spec>`: run the workflow above for one approved spec.
- `/kitchen-crew:upgrade`: compare this file and `scripts/set-stage.sh` with the latest templates after a plugin update.
- Plugin hooks deny push, merge, deploy, and publish commands from subagents, and ask before running them in the main session. Set `KITCHEN_CREW_GUARD=off` to turn the hooks off.

## Task tracking (GitHub Projects)

All tasks live as GitHub issues on one shared GitHub Projects board. Only the main session updates the board; subagents never do.

- Board: owner `[@me or org name]`, project number `[N]`. Export these before using the script: `export PROJECT_OWNER=[..] PROJECT_NUMBER=[..]`.
- Columns (the project's `Status` field): Backlog, Spec, Tests, Coding, Review, Awaiting approval, Blocked, Done.

**Capture an idea** in the backlog, before it has a spec:

```
gh issue create --title "<short idea title>" --body "<what and why, a few lines>"
scripts/set-stage.sh <issue-number> "Backlog"
```

**Create the issue** after the spec is approved, if it did not start in the backlog:

```
gh issue create --title "<short task title>" --body "Spec: docs/specs/<file>.md"
scripts/set-stage.sh <issue-number> "Spec"
```

**Move the task** at each step of the workflow:

```
scripts/set-stage.sh <issue-number> "<column>"
```

**Comment on the issue** only at these points, with a short summary (3-6 lines, no full logs):

- After tests are written: number of tests and which acceptance criteria they cover.
- After each review round: verdict and the critical items.
- When moving to Blocked: what is blocking and what you need from the user.
- When moving to Awaiting approval: changed files, test result, review verdict, migrations or env vars to note.

Start every comment with the name of the agent whose work it reports, in bold brackets, so the board shows who did what even though all comments come from the same GitHub account:

- `**[poison-taster]**` for test results
- `**[master-chef]**` for implementation summaries
- `**[michelin-judge]**` for review verdicts
- `**[kitchen-keeper]**` for the main session's own updates (Blocked, Awaiting approval)

```
gh issue comment <issue-number> --body "**[michelin-judge]** Round 2: PASS. No critical issues."
```

If a `gh` command fails (for example missing `project` scope), report it to the user once and continue the task; tracking must never block the work.

## Hard rules

- No `git push`, merge, or deploy (Vercel, Railway, EAS) unless the user explicitly asks.
- On GitHub, the only allowed writes are: creating issues, commenting on issues, and updating the project board. Never close, delete, or edit others' issues, and never change repository settings.
- No write commands against the production or staging database. All experiments use local Supabase.
- Schema changes only through migration files in `supabase/migrations/`.
- New tables must have RLS enabled with policies.
- The `service_role` key and all secrets are server-only. Never in `NEXT_PUBLIC_*`, `EXPO_PUBLIC_*`, the mobile bundle, or the extension.
- New environment variables must be added to `.env.example`.
- No new dependencies without asking.
- Vitest is the only unit test runner. Detox's own runner configuration stays separate and is used only for mobile E2E.

## Code conventions

- [File, component, and function naming]
- [Validation library, e.g. zod]
- [Data fetching and state management]
- [Redis key naming, e.g. `<env>:<feature>:<id>`]
- [Commit message format]

## Environments

| Environment | Web | Backend/workers | Database | Mobile |
| --- | --- | --- | --- | --- |
| Local | localhost | localhost | Supabase local | Development build |
| Preview | Vercel preview | [Railway ...] | [...] | [EAS preview] |
| Production | Vercel | Railway | Supabase production | [EAS production] |
