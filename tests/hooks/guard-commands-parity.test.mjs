// Spec acceptance criterion 8: same verdict for Claude and Antigravity input formats.
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GUARD_COMMANDS, makeEnv, makeInput, runHook, makeAgyInput, runAgy } from './helpers.mjs';

// Commands copied from tests/hooks/guard-commands.test.mjs. `guarded`: true = deny/ask, false = no decision.
const BASH_CASES = [
  // GUARDED
  ...[
    'git push', 'git push origin main', 'gh pr merge 12', 'gh release create v1', 'vercel deploy',
    'vercel --prod', 'vercel promote url', 'railway up', 'railway deploy', 'railway redeploy',
    'supabase db push', 'supabase db reset --linked', 'supabase functions deploy fn',
    'supabase secrets set K=V', 'eas build', 'eas submit', 'eas update', 'npm publish',
    'pnpm publish', 'yarn publish',
  ].map((c) => [c, true]),
  // CHAINED
  ...[
    'pnpm test && git push', 'pnpm test; git push', 'echo x | git push', 'pnpm test || git push',
    'bash -c "git push"', "sh -c 'pnpm test && git push'",
  ].map((c) => [c, true]),
  // R2 / R3 deny
  ...[
    '{ git push; }', 'if true; then git push; fi', '! git push', 'npx eas-cli build',
    'npx vercel@latest deploy --prod', 'timeout 60 git push', 'sudo -u root git push',
    'echo git push | bash', 'supabase db reset --linked=true', 'vercel', 'vercel --yes',
    'git commit -m "use <<EOF heredocs"\ngit push', 'vercel rollback',
  ].map((c) => [c, true]),
  // SAFE / R2 / R3 pass
  ...[
    'git status', 'git diff', 'git commit -m "push fix"', 'pnpm test', 'supabase start',
    'supabase db reset', 'npm test', 'echo "git push"', 'cat <<EOF\ngit push\nEOF',
    "echo '$(git push)'", 'npm test -- --grep publish', 'pnpm add -D vercel@latest',
    'vercel --version', 'vercel ls', 'vercel env pull', 'echo ${HOME}',
  ].map((c) => [c, false]),
];

// ---- 0.2.3 categories: need project files. Third element names a fixture. ----
const tmpDirs = [];
const mkFixture = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-parity-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
};
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

const FIXTURES = {
  pkg: mkFixture({
    'package.json': JSON.stringify({
      name: 'app',
      scripts: {
        build: 'next build', test: 'vitest run', deploy: 'vercel --prod',
        ship: 'git push', 'release:notes': 'node scripts/notes.mjs',
      },
    }),
    'scripts/notes.mjs': 'console.log("notes");\n',
  }),
  pre: mkFixture({ 'package.json': JSON.stringify({ scripts: { predeploy: 'git push', deploy: 'echo done' } }) }),
  post: mkFixture({ 'package.json': JSON.stringify({ scripts: { deploy: 'echo build', postdeploy: 'vercel --prod' } }) }),
  pnpmWs: mkFixture({
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    'package.json': JSON.stringify({ name: 'root', scripts: { build: 'echo root-build' } }),
    'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel --prod' } }),
    'packages/shared/package.json': JSON.stringify({ name: 'shared', scripts: { build: 'tsc' } }),
  }),
  turbo: mkFixture({
    'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*'] }),
    'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel --prod' } }),
  }),
  turboSafe: mkFixture({
    'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*'] }),
    'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'echo dry-run' } }),
  }),
  scripts: mkFixture({
    'scripts/go.sh': '#!/bin/bash\ngit push origin main\n',
    'scripts/setup.sh': '#!/bin/sh\necho setup\n',
  }),
};

const FIXTURE_CASES = [
  ['pnpm run deploy', true, 'pkg'],
  ['pnpm deploy', true, 'pkg'],
  ['npm run ship', true, 'pkg'],
  ['pnpm test', false, 'pkg'],
  ['pnpm release:notes', false, 'pkg'],
  ['npm run deploy', true, 'pre'],
  ['npm run deploy', true, 'post'],
  ['pnpm --filter web deploy', true, 'pnpmWs'],
  ['pnpm -r deploy', true, 'pnpmWs'],
  ['pnpm --filter shared build', false, 'pnpmWs'],
  ['turbo run deploy', true, 'turbo'],
  ['turbo run deploy', false, 'turboSafe'],
  ['nx run web:deploy', true, 'pkg'],
  ['nx run deploy:build', false, 'pkg'],
  ['make deploy', true, 'pkg'],
  ['make test', false, 'pkg'],
  ['./scripts/go.sh', true, 'scripts'],
  ['bash scripts/go.sh', true, 'scripts'],
  ['./scripts/setup.sh', false, 'scripts'],
  ['gh api -X PUT repos/o/r/pulls/1/merge', true, 'pkg'],
  ['gh api repos/o/r/pulls', false, 'pkg'],
];

const PS_CASES = [
  ['git push', true],
  ['vercel --prod', true],
  ['if ($true) { git push }', true],
  ['foreach ($r in $list) { git push }', true],
  ["iex 'git push'", true],
  ['Invoke-Expression "git push"', true],
  ['Start-Process git -ArgumentList push', true],
  ['gi`t push', true],
  ['git status', false],
  ['pnpm test', false],
];

const claudeVerdict = (r) => {
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout.trim() === '') return 'none';
  const d = JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
  return d; // 'deny' | 'ask'
};
const agyVerdict = (r) => {
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout.trim() === '') return 'none';
  const d = JSON.parse(r.stdout).decision;
  return d === 'force_ask' ? 'ask' : d;
};

const expected = (guarded, sub) => (!guarded ? 'none' : sub ? 'deny' : 'ask');

const run = (cases, { claudeTool, shell, label }) => {
  for (const sub of [true, false]) {
    describe(`parity [${label}] ${sub ? 'subagent' : 'main session'}`, () => {
      for (const [cmd, guarded, fixture] of cases) {
        test(fixture ? `${JSON.stringify(cmd)} [${fixture}]` : JSON.stringify(cmd), () => {
          const dir = fixture ? FIXTURES[fixture] : undefined;
          const claude = claudeVerdict(
            runHook(
              GUARD_COMMANDS,
              makeInput({
                toolName: claudeTool,
                toolInput: { command: cmd },
                agent: sub ? 'kitchen-crew:master-chef' : undefined,
                ...(dir ? { cwd: dir } : {}),
              }),
              { env: makeEnv(dir ? { CLAUDE_PROJECT_DIR: dir } : {}) },
            ),
          );
          const agy = agyVerdict(
            runAgy(
              makeAgyInput({ command: cmd, sub, ...(dir ? { cwd: dir, workspacePaths: [dir] } : {}) }),
              { shell },
            ),
          );
          assert.equal(agy, claude, `platforms disagree for ${JSON.stringify(cmd)}`);
          assert.equal(claude, expected(guarded, sub));
        });
      }
    });
  }
};

run(BASH_CASES, { claudeTool: 'Bash', shell: 'bash', label: 'bash' });
run(FIXTURE_CASES, { claudeTool: 'Bash', shell: 'bash', label: 'bash fixtures' });
run(PS_CASES, { claudeTool: 'PowerShell', shell: 'powershell', label: 'powershell' });

test('parity table has at least 30 commands', () => {
  assert.ok(BASH_CASES.length + FIXTURE_CASES.length + PS_CASES.length >= 30);
});
