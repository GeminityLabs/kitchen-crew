// Tests for plugins/kitchen-crew/hooks/guard-commands.mjs (spec section 1, acceptance criterion 2).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUARD_COMMANDS,
  makeEnv,
  makeInput,
  runHook,
  expectDecision,
  expectPass,
  expectFailOpen,
} from './helpers.mjs';

const GUARDED = [
  'git push',
  'git push origin main',
  'gh pr merge 12',
  'gh release create v1',
  'vercel deploy',
  'vercel --prod',
  'vercel promote url',
  'railway up',
  'railway deploy',
  'railway redeploy',
  'supabase db push',
  'supabase db reset --linked',
  'supabase functions deploy fn',
  'supabase secrets set K=V',
  'eas build',
  'eas submit',
  'eas update',
  'npm publish',
  'pnpm publish',
  'yarn publish',
];

const CHAINED = [
  'pnpm test && git push',
  'pnpm test; git push',
  'echo x | git push',
  'pnpm test || git push',
  'bash -c "git push"',
  "sh -c 'pnpm test && git push'",
];

const SAFE = [
  'git status',
  'git diff',
  'git commit -m "push fix"',
  'git commit -m "fix: vercel deploy script"',
  'pnpm test',
  'supabase start',
  'supabase db reset',
  'npm test',
  'echo "git push"',
];

const SUBAGENTS = ['kitchen-crew:poison-taster', 'poison-taster'];

const bash = (command, agent, extra) =>
  makeInput({ toolName: 'Bash', toolInput: { command }, agent, extra });

describe('guard-commands: guarded commands from a subagent are denied', () => {
  for (const agent of SUBAGENTS) {
    for (const cmd of GUARDED) {
      test(`[${agent}] deny: ${cmd}`, () => {
        const reason = expectDecision(runHook(GUARD_COMMANDS, bash(cmd, agent)), 'deny');
        assert.match(reason, /main session/i);
      });
    }
  }
});

describe('guard-commands: guarded commands from the main session ask', () => {
  for (const cmd of GUARDED) {
    test(`[main] ask: ${cmd}`, () => {
      expectDecision(runHook(GUARD_COMMANDS, bash(cmd, undefined)), 'ask');
    });
  }

  test('main session started with --agent (agent_type, no agent_id) asks, not denies', () => {
    const input = bash('git push', undefined, { agent_type: 'kitchen-crew:master-chef' });
    assert.equal('agent_id' in input, false);
    expectDecision(runHook(GUARD_COMMANDS, input), 'ask');
  });
});

describe('guard-commands: chains and wrappers are caught', () => {
  for (const cmd of CHAINED) {
    test(`[subagent] deny: ${cmd}`, () => {
      const reason = expectDecision(
        runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')),
        'deny',
      );
      assert.match(reason, /main session/i);
    });
    test(`[main] ask: ${cmd}`, () => {
      expectDecision(runHook(GUARD_COMMANDS, bash(cmd, undefined)), 'ask');
    });
  }

  test('PowerShell tool: git push from subagent is denied', () => {
    const input = makeInput({
      toolName: 'PowerShell',
      toolInput: { command: 'git push' },
      agent: 'kitchen-crew:master-chef',
    });
    const reason = expectDecision(runHook(GUARD_COMMANDS, input), 'deny');
    assert.match(reason, /main session/i);
  });

  test('PowerShell tool: git push from main session asks', () => {
    const input = makeInput({ toolName: 'PowerShell', toolInput: { command: 'git push' } });
    expectDecision(runHook(GUARD_COMMANDS, input), 'ask');
  });
});

describe('guard-commands: safe commands pass through', () => {
  for (const cmd of SAFE) {
    test(`[subagent] pass: ${cmd}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:poison-taster')));
    });
    test(`[main] pass: ${cmd}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, undefined)));
    });
  }
});

describe('guard-commands: KITCHEN_CREW_GUARD=off allows everything', () => {
  const env = makeEnv({ KITCHEN_CREW_GUARD: 'off' });
  for (const cmd of [...GUARDED, ...CHAINED]) {
    test(`[subagent] pass with guard off: ${cmd}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:poison-taster'), { env }));
    });
  }
  for (const cmd of ['git push', 'vercel --prod', 'pnpm test && git push']) {
    test(`[main] pass with guard off: ${cmd}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, undefined), { env }));
    });
  }
});

describe('guard-commands: malformed input fails open', () => {
  test('non-JSON stdin', () => {
    expectFailOpen(runHook(GUARD_COMMANDS, 'this is not json {'));
  });
  test('empty stdin', () => {
    expectFailOpen(runHook(GUARD_COMMANDS, ''));
  });
  test('missing tool_input', () => {
    const input = bash('git push', 'poison-taster');
    delete input.tool_input;
    expectFailOpen(runHook(GUARD_COMMANDS, input));
  });
  test('command is not a string', () => {
    const input = makeInput({ toolName: 'Bash', toolInput: { command: 42 }, agent: 'poison-taster' });
    expectFailOpen(runHook(GUARD_COMMANDS, input));
  });
});

describe('guard-commands: non-guarded tools pass through', () => {
  test('Read tool passes', () => {
    const input = makeInput({
      toolName: 'Read',
      toolInput: { file_path: '/home/u/proj/README.md' },
      agent: 'kitchen-crew:poison-taster',
    });
    expectPass(runHook(GUARD_COMMANDS, input));
  });
});

describe('guard-commands: same action twice is stable', () => {
  test('two identical deny runs give identical output', () => {
    const input = bash('git push', 'poison-taster');
    const a = runHook(GUARD_COMMANDS, input);
    const b = runHook(GUARD_COMMANDS, input);
    expectDecision(a, 'deny');
    assert.equal(a.stdout, b.stdout);
  });
});

// ---- Round 2: gaps found in review ----

const R2_BASH_DENY = [
  // compound syntax
  '{ git push; }',
  'if true; then git push; fi',
  'for r in a b; do git push $r; done',
  '! git push',
  'while false; do eas build; done',
  // runners / wrappers
  'npx eas-cli build',
  'npx vercel@latest deploy --prod',
  'npx supabase@latest db push',
  'pnpm --filter web exec vercel --prod',
  'npm exec --yes -- vercel@41 deploy',
  'pnpm vercel deploy',
  'yarn eas build',
  'bun x vercel --prod',
  'timeout 60 git push',
  'nice -n 10 git push',
  'sudo -u root git push',
  'watch git push',
  'doppler run -- vercel deploy',
  'pnpm -r publish',
  'pnpm --filter web publish',
  'yarn npm publish',
  // substitution / quoting
  'echo "`git push`"',
  'echo "$(cd x && (git push))"',
  "bash -c -- 'git push'",
  'echo git push | bash',
  "bash <<< 'git push'",
  'bash <<EOF\ngit push\nEOF',
  // supabase / vercel variants
  'supabase db reset --linked=true',
  'supabase db reset --db-url postgres://x',
  'vercel',
  'vercel --yes',
];

const R2_PS_DENY = [
  'if ($true) { git push }',
  'foreach ($r in $list) { git push }',
  "iex 'git push'",
  'Invoke-Expression "git push"',
  'Start-Process git -ArgumentList push',
  'gi`t push',
  'git `\npush',
];

const R2_BASH_PASS = [
  "git commit -m \"$(cat <<'EOF'\nfix: tidy\n\nnpm publish now runs in CI\ngit push happens later\nEOF\n)\"",
  'cat <<EOF\ngit push\nEOF',
  "echo '$(git push)'",
  'npm test -- --grep publish',
  'pnpm add -D vercel@latest',
  'npm install eas-cli',
  'vercel --version',
  'vercel --help',
  'vercel env ls',
  'vercel logs x',
  'echo ${HOME}',
];

describe('guard-commands r2: Bash compound/wrapper/substitution forms from a subagent are denied', () => {
  for (const cmd of R2_BASH_DENY) {
    test(`[subagent] deny: ${JSON.stringify(cmd)}`, () => {
      const reason = expectDecision(
        runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')),
        'deny',
      );
      assert.match(reason, /main session/i);
    });
  }
});

describe('guard-commands r2: PowerShell forms from a subagent are denied', () => {
  for (const cmd of R2_PS_DENY) {
    test(`[subagent][PowerShell] deny: ${JSON.stringify(cmd)}`, () => {
      const input = makeInput({
        toolName: 'PowerShell',
        toolInput: { command: cmd },
        agent: 'kitchen-crew:master-chef',
      });
      const reason = expectDecision(runHook(GUARD_COMMANDS, input), 'deny');
      assert.match(reason, /main session/i);
    });
  }
});

describe('guard-commands r2: look-alike safe commands from a subagent pass', () => {
  for (const cmd of R2_BASH_PASS) {
    test(`[subagent] pass: ${JSON.stringify(cmd)}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:poison-taster')));
    });
  }
});

// ---- Round 3: heredoc-marker confusion and bare vercel variants ----

const R3_DENY = [
  'git commit -m "use <<EOF heredocs"\ngit push',
  'echo "<<EOF"\nnpm publish',
  '# note <<END\ngit push',
  'grep x <<< hello\ngit push',
  "cat <<'EOF' | bash\ngit push\nEOF",
  'cat <<EOF\nhello\nEOF\ngit push',
  'vercel --token "$VERCEL_TOKEN" --yes',
  'vercel --scope team --yes',
  'vercel apps/web',
  'vercel redeploy x',
  'vercel rollback',
];

const R3_PASS = [
  "git commit -m \"$(cat <<'EOF'\nfix: don't break\n\ngit push later\nEOF\n)\"",
  'cat <<-EOF\n\tnpm publish\n\tEOF',
  'vercel ls',
  'vercel env pull',
  'vercel dev',
  'vercel whoami',
  'vercel domains ls',
  'vercel --token x ls',
];

describe('guard-commands r3: subagent deny', () => {
  for (const cmd of R3_DENY) {
    test(`[subagent] deny: ${JSON.stringify(cmd)}`, () => {
      const reason = expectDecision(
        runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')),
        'deny',
      );
      assert.match(reason, /main session/i);
    });
  }
});

describe('guard-commands r3: subagent pass', () => {
  for (const cmd of R3_PASS) {
    test(`[subagent] pass: ${JSON.stringify(cmd)}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:poison-taster')));
    });
  }
});

// ---- 0.2.3: package scripts, task runners, make, script files, gh api ----

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

const makeTempProject = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-v023-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
};

describe('0.2.3: package scripts', () => {
  const dirs = [];
  const mkProj = (files) => {
    const d = makeTempProject(files);
    dirs.push(d);
    return d;
  };
  after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });

  const basicDir = mkProj({
    'package.json': JSON.stringify({
      name: 'app',
      scripts: {
        build: 'next build',
        test: 'vitest run',
        dev: 'next dev',
        lint: 'eslint .',
        typecheck: 'tsc --noEmit',
        start: 'next start',
        deploy: 'vercel --prod',
        'deploy:prod': 'railway up',
        ship: 'pnpm build && pnpm deploy:prod',
        'release:notes': 'node scripts/notes.mjs',
      },
    }),
    'scripts/notes.mjs': 'console.log("notes");\n',
  });

  const DEPLOY_FORMS = [
    'pnpm run deploy',
    'pnpm deploy',
    'npm run deploy',
    'npm run-script deploy',
    'yarn deploy',
    'yarn run deploy',
    'bun run deploy',
  ];

  for (const cmd of DEPLOY_FORMS) {
    test(`[subagent] deny: ${cmd}`, () => {
      const reason = expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: basicDir })),
        'deny',
      );
      assert.match(reason, /main session/i);
    });
    test(`[main] ask: ${cmd}`, () => {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, cwd: basicDir })),
        'ask',
      );
    });
  }

  test('script chain: ship -> pnpm build && pnpm deploy:prod -> railway up is caught', () => {
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm ship' }, agent: 'kitchen-crew:master-chef', cwd: basicDir })),
      'deny',
    );
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm ship' }, cwd: basicDir })),
      'ask',
    );
  });

  test('readable and safe script named release:notes passes', () => {
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm release:notes' }, agent: 'kitchen-crew:poison-taster', cwd: basicDir })),
    );
  });

  test('npm predeploy/postdeploy containing guarded command is caught', () => {
    const preDir = mkProj({
      'package.json': JSON.stringify({
        scripts: { predeploy: 'git push', deploy: 'echo done' },
      }),
    });
    const postDir = mkProj({
      'package.json': JSON.stringify({
        scripts: { deploy: 'echo build', postdeploy: 'vercel --prod' },
      }),
    });
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'npm run deploy' }, agent: 'kitchen-crew:master-chef', cwd: preDir })),
      'deny',
    );
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'npm run deploy' }, agent: 'kitchen-crew:master-chef', cwd: postDir })),
      'deny',
    );
  });

  test('npm direct script commands (start, test, stop, restart) resolve package.json', () => {
    const d = mkProj({
      'package.json': JSON.stringify({
        scripts: {
          start: 'next start',
          test: 'vitest',
          stop: 'echo stop',
          restart: 'railway redeploy',
        },
      }),
    });
    expectPass(runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'npm start' }, agent: 'kitchen-crew:master-chef', cwd: d })));
    expectPass(runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'npm test' }, agent: 'kitchen-crew:master-chef', cwd: d })));
    expectPass(runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'npm stop' }, agent: 'kitchen-crew:master-chef', cwd: d })));
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'npm restart' }, agent: 'kitchen-crew:master-chef', cwd: d })),
      'deny',
    );
  });

  test('script cycle (a -> pnpm b, b -> pnpm a) does not hang, crash, or decide', () => {
    const cycleDir = mkProj({
      'package.json': JSON.stringify({
        scripts: { a: 'pnpm b', b: 'pnpm a' },
      }),
    });
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm a' }, agent: 'kitchen-crew:master-chef', cwd: cycleDir })),
    );
  });

  test('directory options (--prefix, -C, --dir, --cwd) and CLAUDE_PROJECT_DIR fallback', () => {
    const rootDir = mkProj({
      'package.json': JSON.stringify({ scripts: { deploy: 'echo safe' } }),
      'apps/web/package.json': JSON.stringify({ scripts: { deploy: 'vercel --prod' } }),
    });
    for (const cmd of [
      'npm --prefix apps/web run deploy',
      'pnpm -C apps/web deploy',
      'pnpm --dir apps/web deploy',
      'yarn --cwd apps/web deploy',
      'bun run --cwd apps/web deploy',
    ]) {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: rootDir })),
        'deny',
      );
    }
    // CLAUDE_PROJECT_DIR fallback when cwd has no package.json
    const emptySub = path.join(rootDir, 'docs');
    fs.mkdirSync(emptySub, { recursive: true });
    const env = makeEnv({ CLAUDE_PROJECT_DIR: basicDir });
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm deploy' }, agent: 'kitchen-crew:master-chef', cwd: emptySub }), { env }),
      'deny',
    );
  });

  test('workspace filters: pnpm --filter, pnpm -r, yarn workspace, npm -w', () => {
    const pnpmWsDir = mkProj({
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
      'package.json': JSON.stringify({ name: 'root', scripts: { build: 'echo root-build' } }),
      'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel --prod' } }),
      'packages/shared/package.json': JSON.stringify({ name: 'shared', scripts: { build: 'tsc' } }),
    });
    const pkgWsDir = mkProj({
      'package.json': JSON.stringify({
        name: 'root',
        workspaces: ['apps/*', 'packages/*'],
      }),
      'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel --prod' } }),
      'packages/shared/package.json': JSON.stringify({ name: 'shared', scripts: { build: 'tsc' } }),
    });

    for (const cmd of ['pnpm --filter web deploy', 'pnpm -r deploy']) {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: pnpmWsDir })),
        'deny',
      );
    }
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm --filter shared build' }, agent: 'kitchen-crew:master-chef', cwd: pnpmWsDir })),
    );
    for (const cmd of ['yarn workspace web deploy', 'npm run deploy -w web']) {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: pkgWsDir })),
        'deny',
      );
    }
    // Unknown workspace falls back to name check
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm --filter unknown deploy' }, agent: 'kitchen-crew:master-chef', cwd: pnpmWsDir })),
      'deny',
    );
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm --filter unknown build' }, agent: 'kitchen-crew:master-chef', cwd: pnpmWsDir })),
    );
  });

  test('missing package.json falls back to name check', () => {
    const emptyDir = mkProj({});
    for (const cmd of ['pnpm run deploy', 'npm run release', 'pnpm ship', 'yarn publish:app', 'bun run promote:prod']) {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: emptyDir })),
        'deny',
      );
    }
    for (const cmd of ['pnpm run typecheck', 'npm run build', 'yarn custom-check', 'bun run dev']) {
      expectPass(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: emptyDir })),
      );
    }
  });

  test('malformed package.json and >256KB package.json fail open for body and apply name check', () => {
    const badJsonDir = mkProj({ 'package.json': '{ not valid json' });
    const bigJsonDir = mkProj({
      'package.json': JSON.stringify({ scripts: { deploy: 'echo safe' }, pad: 'x'.repeat(270 * 1024) }),
    });
    for (const d of [badJsonDir, bigJsonDir]) {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm run deploy' }, agent: 'kitchen-crew:master-chef', cwd: d })),
        'deny',
      );
      expectPass(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'pnpm run build' }, agent: 'kitchen-crew:master-chef', cwd: d })),
      );
    }
  });
});

describe('0.2.3: task runners, make, and script files', () => {
  const dirs = [];
  const mkProj = (files) => {
    const d = makeTempProject(files);
    dirs.push(d);
    return d;
  };
  after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });

  test('turbo run deploy resolved via workspace script, and turbo run deploy with no resolvable script', () => {
    const wsGuarded = mkProj({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*'] }),
      'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel --prod' } }),
    });
    const wsSafe = mkProj({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*'] }),
      'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'echo dry-run' } }),
    });
    const noScript = mkProj({
      'package.json': JSON.stringify({ name: 'root', scripts: { build: 'echo ok' } }),
    });

    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'turbo run deploy' }, agent: 'kitchen-crew:master-chef', cwd: wsGuarded })),
      'deny',
    );
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'turbo deploy' }, cwd: wsGuarded })),
      'ask',
    );
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'turbo run deploy' }, agent: 'kitchen-crew:master-chef', cwd: wsSafe })),
    );
    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'turbo run deploy' }, agent: 'kitchen-crew:master-chef', cwd: noScript })),
      'deny',
    );
  });

  test('nx and make name check on target', () => {
    for (const cmd of ['nx run web:deploy', 'nx deploy web', 'make deploy', 'make release-prod']) {
      expectDecision(
        runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')),
        'deny',
      );
      expectDecision(
        runHook(GUARD_COMMANDS, bash(cmd, undefined)),
        'ask',
      );
    }
    for (const cmd of ['make test', 'make build', 'nx run deploy:build', 'nx build deploy']) {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')));
    }
  });

  test('script files: project shell scripts are scanned; missing or non-shell scripts use name check', () => {
    const proj = mkProj({
      'scripts/deploy.sh': '#!/bin/sh\necho hi\n',
      'scripts/go.sh': '#!/bin/bash\ngit push origin main\n',
      'scripts/setup.sh': '#!/bin/sh\necho setup\n',
      'scripts/publish.mjs': 'console.log("publish");\n',
      'scripts/notes.mjs': 'console.log("notes");\n',
    });
    const outside = mkProj({
      'deploy.sh': '#!/bin/sh\necho outside\n',
    });

    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: './scripts/deploy.sh' }, agent: 'kitchen-crew:master-chef', cwd: proj })),
    );
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'bash scripts/deploy.sh' }, agent: 'kitchen-crew:master-chef', cwd: proj })),
    );
    for (const cmd of [
      './scripts/go.sh',
      'bash scripts/go.sh',
      'sh ./scripts/missing-deploy.sh',
      './scripts/missing-deploy.sh',
      'node scripts/publish.mjs',
      `${path.join(outside, 'deploy.sh').replace(/\\/g, '/')}`,
    ]) {
      expectDecision(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd: proj })),
        'deny',
      );
    }
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'node scripts/notes.mjs' }, agent: 'kitchen-crew:master-chef', cwd: proj })),
    );
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: './scripts/setup.sh' }, agent: 'kitchen-crew:master-chef', cwd: proj })),
    );
  });
});

describe('0.2.3: GitHub API calls', () => {
  const dirs = [];
  after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });

  const GH_GUARDED = [
    'gh api -X PUT repos/o/r/pulls/1/merge',
    'gh api --method put repos/o/r/pulls/42/merge',
    'gh api --method post repos/o/r/releases -f tag_name=v1',
    'gh api -X POST repos/o/r/merges -f base=main -f head=dev',
    'gh api repos/o/r/releases -f tag_name=v1',
    'gh api graphql -f query="mutation { mergePullRequest(input: {pullRequestId: \\"1\\"}) { clientMutationId } }"',
    'gh api graphql -F query="mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }"',
    'gh api graphql -f query="mutation { createRelease(input: {}) { release { id } } }"',
  ];

  for (const cmd of GH_GUARDED) {
    test(`[subagent] deny: ${cmd}`, () => {
      const reason = expectDecision(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')), 'deny');
      assert.match(reason, /main session/i);
    });
    test(`[main] ask: ${cmd}`, () => {
      expectDecision(runHook(GUARD_COMMANDS, bash(cmd, undefined)), 'ask');
    });
  }

  test('gh api graphql with --input inside project is caught; outside project fails open', () => {
    const proj = makeTempProject({
      'query.json': JSON.stringify({ query: 'mutation { mergePullRequest(input: {}) { clientMutationId } }' }),
    });
    const outside = makeTempProject({
      'query.json': JSON.stringify({ query: 'mutation { mergePullRequest(input: {}) { clientMutationId } }' }),
    });
    dirs.push(proj, outside);

    expectDecision(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: 'gh api graphql --input query.json' }, agent: 'kitchen-crew:master-chef', cwd: proj })),
      'deny',
    );
    expectPass(
      runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: `gh api graphql --input ${path.join(outside, 'query.json').replace(/\\/g, '/')}` }, agent: 'kitchen-crew:master-chef', cwd: proj })),
    );
  });

  test('gh api safe reads and non-release/merge writes pass', () => {
    for (const cmd of [
      'gh api repos/o/r/pulls',
      'gh api repos/o/r/releases',
      'gh api -X POST repos/o/r/issues/1/comments -f body=hi',
      'gh api graphql -f query="{ viewer { login } }"',
    ]) {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, 'kitchen-crew:master-chef')));
    }
  });
});

describe('0.2.3: no new false positives on everyday commands', () => {
  const dirs = [];
  after(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  });
  const proj = makeTempProject({
    'package.json': JSON.stringify({
      name: 'app',
      scripts: {
        test: 'vitest run',
        dev: 'next dev',
        build: 'next build',
        lint: 'eslint .',
        typecheck: 'tsc --noEmit',
        start: 'next start',
      },
    }),
    'scripts/setup.sh': '#!/bin/sh\necho setup\n',
  });
  dirs.push(proj);

  const EVERYDAY = [
    'pnpm test',
    'pnpm dev',
    'pnpm build',
    'pnpm lint',
    'pnpm install',
    'pnpm add zod',
    'npm run typecheck',
    'npm start',
    'yarn test',
    'bun run dev',
    'make test',
    'make build',
    './scripts/setup.sh',
    'turbo run build',
    'gh api repos/o/r/pulls',
    'gh api -X POST repos/o/r/issues/1/comments',
  ];

  for (const cmd of EVERYDAY) {
    test(`[subagent] pass in project: ${cmd}`, () => {
      expectPass(
        runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:poison-taster', cwd: proj })),
      );
    });
    test(`[main] pass without package.json: ${cmd}`, () => {
      expectPass(runHook(GUARD_COMMANDS, bash(cmd, undefined)));
    });
  }
});

describe('0.2.3: review fixes', () => {
  const proj = makeTempProject({
    'package.json': JSON.stringify({ scripts: { go: 'vercel --prod' } }),
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    'packages/a/package.json': JSON.stringify({ name: 'a', scripts: {} }),
    'scripts/outer.sh': './scripts/inner.sh\n',
    'scripts/inner.sh': 'git push\n',
    'scripts/go.sh': 'git push\n',
    'scripts/go.env': 'git push\n',
    'packages/release-notes/index.js': '1;\n',
    'src/deploy/config.ts': '1;\n',
  });
  after(() => fs.rmSync(proj, { recursive: true, force: true }));
  const run = (command, cwd = proj) =>
    runHook(GUARD_COMMANDS, makeInput({ toolName: 'Bash', toolInput: { command }, agent: 'kitchen-crew:master-chef', cwd }));

  for (const cmd of [
    'gh api -X PUT repos/{owner}/{repo}/pulls/1/merge',
    'gh api -XPUT /repos/{owner}/{repo}/pulls/1/merge',
    'gh api repos/{owner}/{repo}/releases -f tag_name=v1',
    'pnpm -w go',
    'pnpm --workspace-root run go',
    './scripts/outer.sh',
    'source scripts/go.sh',
    '. ./scripts/go.sh',
    'source scripts/go.env',
    'bash < scripts/go.sh',
    'sh <scripts/go.sh',
    'source scripts/deploy.sh',
    '{ git push; }',
  ]) {
    test(`deny: ${cmd}`, () => {
      expectDecision(run(cmd), 'deny');
    });
  }

  test('pnpm -w go from a workspace package reads the root script', () => {
    expectDecision(run('pnpm -w go', path.join(proj, 'packages', 'a')), 'deny');
  });

  for (const cmd of [
    'pnpm -w add -D release-it',
    'pnpm -w add -D semantic-release',
    'node packages/release-notes/index.js',
    'tsx src/deploy/config.ts',
  ]) {
    test(`pass: ${cmd}`, () => {
      expectPass(run(cmd));
    });
  }
});
