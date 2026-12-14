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
